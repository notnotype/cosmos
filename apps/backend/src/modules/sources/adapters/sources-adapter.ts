import type { CreateSourceCommand, SourceSnapshot, UpdateSourceCommand } from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import { SourceNotFoundError, SourceRevisionConflictError } from "../../../shared/primitives/index.js";
import { parseSourceRevisionId, requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { CatalogPort } from "../../catalog/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import {
    firstRunPerSource,
    latestRunRowsPerSource,
    mergeRunDiagnostics,
    projectSourceSnapshot,
    requireSourceManifest,
    type SourceRunDiagnostics,
} from "./source-projection.js";

export async function loadLatestRunDiagnostics(
    db: Pick<Prisma.TransactionClient, "run" | "workflowRun">,
    where: { sourceInstanceId: string } | { planId: string },
): Promise<SourceRunDiagnostics | null> {
    const [latestRun, latestWorkflowRun] = await Promise.all([
        db.run.findFirst({ where, orderBy: { createdAt: "desc" } }),
        db.workflowRun.findFirst({ where, orderBy: { createdAt: "desc" } }),
    ]);
    return mergeRunDiagnostics(latestRun, latestWorkflowRun);
}

export class PrismaSourcesAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly catalog: CatalogPort,
        private readonly domainEvents: DomainEventWriterPort,
    ) {}

    async toSourceSnapshot(
        source: Prisma.SourceInstanceGetPayload<{}>,
        db: Prisma.TransactionClient | PrismaClient = this.prisma,
    ): Promise<SourceSnapshot> {
        const latest = await loadLatestRunDiagnostics(db, { sourceInstanceId: source.id });
        const manifest = requireSourceManifest(this.catalog, source);
        const plan = await db.collectionPlan.findUnique({
            where: { sourceId: source.id },
            include: { triggerBindings: true, connection: true },
        });
        if (!plan) {
            throw new Error(`Source has no collection plan: ${source.id}`);
        }
        return projectSourceSnapshot({ source, manifest, plan, latest });
    }

    async createSource(input: CreateSourceCommand): Promise<SourceSnapshot> {
        const manifest = this.catalog.getSourceDefinitionByRef(input.sourceDefinitionRef);
        if (!manifest || manifest.status !== "enabled" || !manifest.operationIds.includes(input.operationId)) {
            throw new Error(`Source definition is not available: ${input.sourceDefinitionRef}`);
        }
        const source = await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            const created = await db.sourceInstance.create({
                data: {
                    name: input.name,
                    kind: manifest.id,
                    sourceDefinitionRef: manifest.ref,
                    operationId: input.operationId,
                    configJson: JSON.stringify(input.config),
                    enabled: false,
                    revision: 1,
                },
            });
            const plan = await db.collectionPlan.create({
                data: {
                    id: `plan:${created.id}`,
                    name: created.name,
                    sourceId: created.id,
                    connectionId: input.connectionId ?? null,
                    mediaPolicyJson: null,
                    enabled: false,
                    revision: 1,
                },
            });
            if (input.scheduleIntervalMs !== undefined) {
                await db.triggerBinding.create({
                    data: {
                        sourceId: created.id,
                        planId: plan.id,
                        kind: "schedule",
                        configJson: JSON.stringify({ intervalMs: input.scheduleIntervalMs }),
                        enabled: true,
                        revision: 1,
                    },
                });
            }
            return created;
        });
        return this.toSourceSnapshot(source);
    }

    async listSources(): Promise<readonly SourceSnapshot[]> {
        const sources = await this.prisma.sourceInstance.findMany({
            where: { deletedAt: null },
            orderBy: { createdAt: "asc" },
        });
        if (sources.length === 0) {
            return [];
        }
        const sourceIds = sources.map((source) => source.id);
        const [plans, legacyRuns, workflowRuns] = await Promise.all([
            this.prisma.collectionPlan.findMany({
                where: { sourceId: { in: sourceIds } },
                include: { triggerBindings: true, connection: true },
            }),
            latestRunRowsPerSource(this.prisma, "Run", sourceIds),
            latestRunRowsPerSource(this.prisma, "WorkflowRun", sourceIds),
        ]);
        const planBySource = new Map(plans.map((plan) => [plan.sourceId, plan]));
        const legacyBySource = firstRunPerSource(legacyRuns);
        const workflowBySource = firstRunPerSource(workflowRuns);
        return sources.map((source) => {
            const manifest = requireSourceManifest(this.catalog, source);
            const plan = planBySource.get(source.id);
            if (!plan) {
                throw new Error(`Source has no collection plan: ${source.id}`);
            }
            return projectSourceSnapshot({
                source,
                manifest,
                plan,
                latest: mergeRunDiagnostics(
                    legacyBySource.get(source.id) ?? null,
                    workflowBySource.get(source.id) ?? null,
                ),
            });
        });
    }

    async getSource(sourceId: string): Promise<SourceSnapshot | null> {
        const source = await this.prisma.sourceInstance.findFirst({
            where: { id: sourceId, deletedAt: null },
        });
        return source ? this.toSourceSnapshot(source) : null;
    }

    async updateSource(sourceId: string, input: UpdateSourceCommand): Promise<SourceSnapshot> {
        const expectedRevision = parseSourceRevisionId(sourceId, input.baseRevisionId);
        const current = await this.prisma.sourceInstance.findUnique({ where: { id: sourceId } });
        if (!current || current.deletedAt) throw new SourceNotFoundError(sourceId);
        const updated = await this.prisma.sourceInstance.updateMany({
            where: { id: sourceId, revision: expectedRevision },
            data: {
                ...(input.name !== undefined ? { name: input.name } : {}),
                ...(input.config !== undefined ? { configJson: JSON.stringify(input.config) } : {}),
                revision: { increment: 1 },
            },
        });
        if (updated.count !== 1) throw new SourceRevisionConflictError(sourceId);
        return this.toSourceSnapshot(await this.prisma.sourceInstance.findUniqueOrThrow({ where: { id: sourceId } }));
    }

    async deleteSource(input: {
        sourceId: string;
        baseRevisionId: string;
        idempotencyKey: string;
        actor: string | null;
        reason: string | null;
    }): Promise<SourceSnapshot> {
        const expectedRevision = parseSourceRevisionId(input.sourceId, input.baseRevisionId);
        const current = await this.prisma.sourceInstance.findUnique({ where: { id: input.sourceId } });
        if (!current) throw new SourceNotFoundError(input.sourceId);
        if (current.deletedAt) {
            return this.toSourceSnapshot(current);
        }
        if (current.revision !== expectedRevision) {
            throw new SourceRevisionConflictError(input.sourceId);
        }
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            const updated = await db.sourceInstance.updateMany({
                where: { id: input.sourceId, revision: expectedRevision, deletedAt: null },
                data: { deletedAt: new Date(), revision: expectedRevision + 1 },
            });
            if (updated.count !== 1) throw new SourceRevisionConflictError(input.sourceId);
            await db.collectionPlan.updateMany({
                where: { sourceId: input.sourceId },
                data: { enabled: false },
            });
            await db.triggerBinding.deleteMany({ where: { sourceId: input.sourceId } });
            await this.domainEvents.append(tx, {
                type: "source.deleted.v1",
                aggregateType: "SourceInstance",
                aggregateId: input.sourceId,
                idempotencyKey: input.idempotencyKey,
                payload: {
                    sourceId: input.sourceId,
                    baseRevisionId: input.baseRevisionId,
                    actor: input.actor,
                    reason: input.reason,
                },
            });
        });
        return this.toSourceSnapshot(
            await this.prisma.sourceInstance.findUniqueOrThrow({ where: { id: input.sourceId } }),
        );
    }
}
