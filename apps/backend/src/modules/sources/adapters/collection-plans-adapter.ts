import {
    collectionPlanWebhookEntryPath,
    sourceKnowledgePolicySchema,
    type CollectionPlanSnapshot,
    type SourceMediaPolicy,
    type UpdateCollectionPlanCommand,
} from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    CollectionPlanNotFoundError,
    CollectionPlanRevisionConflictError,
} from "../../../shared/primitives/index.js";
import { parsePlanRevisionId, requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import {
    firstRunPerPlan,
    latestRunRowsPerPlan,
    mergeRunDiagnostics,
} from "./source-projection.js";
import { loadLatestRunDiagnostics } from "./sources-adapter.js";

type CollectionPlanRow = Prisma.CollectionPlanGetPayload<{
    include: { triggerBindings: true; source: { select: { revision: true } } };
}>;

export function projectCollectionPlanSnapshot(
    plan: Prisma.CollectionPlanGetPayload<{}>,
    bindings: readonly Prisma.TriggerBindingGetPayload<{}>[],
    sourceRevision: number,
    latest: { at: Date; error: string | null } | null,
): CollectionPlanSnapshot {
    const scheduleBinding = bindings.find((binding) => binding.kind === "schedule") ?? null;
    const interval = scheduleBinding === null
        ? undefined
        : (JSON.parse(scheduleBinding.configJson) as { intervalMs?: unknown }).intervalMs;
    const webhookBinding = bindings.find((binding) => binding.kind === "webhook") ?? null;
    const webhook = webhookBinding === null || webhookBinding.webhookToken === null
        ? null
        : {
            entryPath: collectionPlanWebhookEntryPath(webhookBinding.webhookToken),
            credentialConfigured: webhookBinding.secretRef !== null,
        };
    return {
        id: plan.id,
        name: plan.name,
        sourceId: plan.sourceId,
        sourceRevisionId: `${plan.sourceId}:${sourceRevision}`,
        connectionId: plan.connectionId,
        mediaPolicy: plan.mediaPolicyJson === null
            ? null
            : JSON.parse(plan.mediaPolicyJson) as SourceMediaPolicy,
        knowledgePolicy: plan.knowledgePolicyJson === null
            ? null
            : sourceKnowledgePolicySchema.parse(JSON.parse(plan.knowledgePolicyJson)),
        overlapPolicy: plan.overlapPolicy as CollectionPlanSnapshot["overlapPolicy"],
        enabled: plan.enabled,
        revisionId: `${plan.id}:${plan.revision}`,
        scheduleIntervalMs: typeof interval === "number" ? interval : null,
        webhook,
        lastRunAt: latest?.at.toISOString() ?? null,
        lastError: latest?.error ?? null,
        createdAt: plan.createdAt.toISOString(),
        updatedAt: plan.updatedAt.toISOString(),
    };
}

export class PrismaCollectionPlansAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
    ) {}

    private async toCollectionPlanSnapshot(plan: CollectionPlanRow): Promise<CollectionPlanSnapshot> {
        const latest = await loadLatestRunDiagnostics(this.prisma, { planId: plan.id });
        return projectCollectionPlanSnapshot(plan, plan.triggerBindings, plan.source.revision, latest);
    }

    async listCollectionPlans(): Promise<readonly CollectionPlanSnapshot[]> {
        const plans = await this.prisma.collectionPlan.findMany({
            where: { source: { deletedAt: null } },
            include: { triggerBindings: true, source: { select: { revision: true } } },
            orderBy: { createdAt: "asc" },
        });
        if (plans.length === 0) {
            return [];
        }
        const planIds = plans.map((plan) => plan.id);
        const [legacyRuns, workflowRuns] = await Promise.all([
            latestRunRowsPerPlan(this.prisma, "Run", planIds),
            latestRunRowsPerPlan(this.prisma, "WorkflowRun", planIds),
        ]);
        const legacyByPlan = firstRunPerPlan(legacyRuns);
        const workflowByPlan = firstRunPerPlan(workflowRuns);
        return plans.map((plan) => projectCollectionPlanSnapshot(
            plan,
            plan.triggerBindings,
            plan.source.revision,
            mergeRunDiagnostics(legacyByPlan.get(plan.id) ?? null, workflowByPlan.get(plan.id) ?? null),
        ));
    }

    async getCollectionPlan(planId: string): Promise<CollectionPlanSnapshot | null> {
        const plan = await this.prisma.collectionPlan.findFirst({
            where: { id: planId, source: { deletedAt: null } },
            include: { triggerBindings: true, source: { select: { revision: true } } },
        });
        return plan ? this.toCollectionPlanSnapshot(plan) : null;
    }

    async updateCollectionPlan(
        planId: string,
        input: UpdateCollectionPlanCommand,
    ): Promise<CollectionPlanSnapshot> {
        const expectedRevision = parsePlanRevisionId(planId, input.baseRevisionId);
        const current = await this.prisma.collectionPlan.findFirst({
            where: { id: planId, source: { deletedAt: null } },
        });
        if (!current) throw new CollectionPlanNotFoundError(planId);
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            const updated = await db.collectionPlan.updateMany({
                where: { id: planId, revision: expectedRevision },
                data: {
                    ...(input.name !== undefined ? { name: input.name } : {}),
                    ...(input.connectionId !== undefined ? { connectionId: input.connectionId } : {}),
                    ...(input.mediaPolicy !== undefined
                        ? {
                            mediaPolicyJson: input.mediaPolicy === null || input.mediaPolicy === undefined
                                ? null
                                : JSON.stringify(input.mediaPolicy),
                        }
                        : {}),
                    ...(input.knowledgePolicy !== undefined
                        ? {
                            knowledgePolicyJson: input.knowledgePolicy === null
                                ? null
                                : JSON.stringify(sourceKnowledgePolicySchema.parse(input.knowledgePolicy)),
                        }
                        : {}),
                    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
                    revision: { increment: 1 },
                },
            });
            if (updated.count !== 1) throw new CollectionPlanRevisionConflictError(planId);
            if (input.scheduleIntervalMs !== undefined) {
                if (input.scheduleIntervalMs === null) {
                    await db.triggerBinding.deleteMany({ where: { planId, kind: "schedule" } });
                } else {
                    await db.triggerBinding.upsert({
                        where: { planId_kind: { planId, kind: "schedule" } },
                        create: {
                            sourceId: current.sourceId,
                            planId,
                            kind: "schedule",
                            configJson: JSON.stringify({ intervalMs: input.scheduleIntervalMs }),
                            enabled: true,
                            revision: 1,
                        },
                        update: {
                            planId,
                            configJson: JSON.stringify({ intervalMs: input.scheduleIntervalMs }),
                            revision: { increment: 1 },
                        },
                    });
                }
            }
        });
        const updatedPlan = await this.getCollectionPlan(planId);
        if (!updatedPlan) throw new CollectionPlanNotFoundError(planId);
        return updatedPlan;
    }

    async listScheduleTriggers(): Promise<readonly {
        planId: string;
        sourceId: string;
        intervalMs: number;
        lastRunAt: string | null;
    }[]> {
        const plans = await this.prisma.collectionPlan.findMany({
            where: { enabled: true, source: { deletedAt: null } },
            include: {
                triggerBindings: true,
                source: { select: { id: true } },
            },
        });
        const result: { planId: string; sourceId: string; intervalMs: number; lastRunAt: string | null }[] = [];
        for (const plan of plans) {
            const binding = plan.triggerBindings.find((row) => row.kind === "schedule");
            if (!binding || !binding.enabled) continue;
            const config = JSON.parse(binding.configJson) as { intervalMs?: number };
            if (typeof config.intervalMs !== "number") continue;
            const latest = await this.prisma.workflowRun.findFirst({
                where: { planId: plan.id },
                orderBy: { createdAt: "desc" },
                select: { finishedAt: true, createdAt: true },
            });
            result.push({
                planId: plan.id,
                sourceId: plan.source.id,
                intervalMs: config.intervalMs,
                lastRunAt: latest ? (latest.finishedAt ?? latest.createdAt).toISOString() : null,
            });
        }
        return result;
    }
}
