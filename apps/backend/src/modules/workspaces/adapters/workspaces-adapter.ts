import {
    workspaceCommandAckSchema,
    workspaceDetailSchema,
    workspaceInputProjectionSchema,
    workspaceInteractionStateSchema,
    workspaceKindSchema,
    workspaceLimits,
    workspaceListSchema,
    type CreateWorkspaceCommand,
    type ListWorkspacesQuery,
    type ReplaceWorkspaceBindingsCommand,
    type UpdateWorkspaceCommand,
    type UpdateWorkspaceInteractionStateCommand,
    type WorkspaceBindingTargetType,
    type WorkspaceCommandAck,
    type WorkspaceDetail,
    type WorkspaceFreshness,
    type WorkspaceInteractionState,
    type WorkspaceList,
} from "@cosmos/api-views";
import type { PrismaClient, WorkspaceArtifactRevision, WorkspaceInputBinding } from "@prisma/client";
import {
    WorkspaceConflictError,
    WorkspaceNotFoundError,
    WorkspaceRevisionConflictError,
} from "../../../shared/primitives/index.js";
import { isUniqueConstraintError } from "../../../shared/storage/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import type {
    WorkspaceBindingTargetResolverPort,
    WorkspaceScheduledRefreshTarget,
    WorkspacesStorePort,
} from "../ports/workspaces-store.port.js";
import {
    parseWorkspaceRefreshPolicy,
    serializeWorkspaceRefreshPolicy,
    toActiveWorkspaceGeneration,
    toWorkspaceInteractionState,
    toWorkspaceRevisionDetail,
    toWorkspaceRevisionSummary,
} from "./workspace-projection.js";

const TERMINAL_RUN_STATUSES = new Set(["completed", "failed", "cancelled"]);

interface CanonicalBindingInput {
    targetType: WorkspaceBindingTargetType;
    targetId: string;
    isPrimaryAnchor: boolean;
}

export class PrismaWorkspacesAdapter implements WorkspacesStorePort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly targetResolver: WorkspaceBindingTargetResolverPort,
    ) {}

    async listWorkspaces(query?: ListWorkspacesQuery): Promise<WorkspaceList> {
        const limit = Math.min(Math.max(query?.limit ?? 50, 1), 100);
        const rows = await this.prisma.workspace.findMany({
            where: {
                deletedAt: null,
                ...(query?.kind ? { kind: query.kind } : {}),
            },
            orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
            take: limit,
            include: {
                bindings: { orderBy: [{ isPrimaryAnchor: "desc" }, { position: "asc" }] },
                revisions: { orderBy: { revision: "desc" }, take: 1 },
                _count: { select: { bindings: true } },
            },
        });

        const activeRunIds = [...new Set(rows.map((row) => row.activeRunId).filter((id): id is string => id !== null))];
        const activeRuns = activeRunIds.length === 0
            ? []
            : await this.prisma.workflowRun.findMany({ where: { id: { in: activeRunIds } } });
        const runById = new Map(activeRuns.map((run) => [run.id, run]));

        const items = await Promise.all(
            rows.map(async (row) => {
                const latestRow = row.revisions[0] ?? null;
                const freshness = await this.computeFreshness(row.bindings, latestRow);
                const activeRun = row.activeRunId ? runById.get(row.activeRunId) : undefined;
                return {
                    id: row.id,
                    title: row.title,
                    description: row.description,
                    kind: workspaceKindSchema.parse(row.kind),
                    revision: row.revision,
                    bindingCount: row._count.bindings,
                    freshness,
                    latestRevision: latestRow ? toWorkspaceRevisionSummary(latestRow) : null,
                    refreshPolicy: parseWorkspaceRefreshPolicy(row.refreshPolicyJson),
                    activeGeneration: toActiveWorkspaceGeneration(row.id, activeRun),
                    createdAt: row.createdAt.toISOString(),
                    updatedAt: row.updatedAt.toISOString(),
                };
            }),
        );

        return workspaceListSchema.parse({ items });
    }

    async getWorkspace(workspaceId: string): Promise<WorkspaceDetail> {
        const row = await this.prisma.workspace.findFirst({
            where: { id: workspaceId, deletedAt: null },
            include: {
                bindings: { orderBy: [{ isPrimaryAnchor: "desc" }, { position: "asc" }] },
                revisions: { orderBy: { revision: "desc" }, take: workspaceLimits.maxRevisionsListed },
                interactionState: true,
            },
        });
        if (!row) {
            throw new WorkspaceNotFoundError(workspaceId);
        }

        const [displayMeta, activeRun] = await Promise.all([
            this.targetResolver.resolveBindingDisplayMetadata(
                row.bindings.map((binding) => ({
                    targetType: binding.targetType as WorkspaceBindingTargetType,
                    targetId: binding.targetId,
                })),
            ),
            row.activeRunId
                ? this.prisma.workflowRun.findUnique({ where: { id: row.activeRunId } })
                : Promise.resolve(null),
        ]);

        const latestRow = row.revisions[0] ?? null;
        const freshness = await this.computeFreshness(row.bindings, latestRow);

        return workspaceDetailSchema.parse({
            id: row.id,
            title: row.title,
            description: row.description,
            kind: workspaceKindSchema.parse(row.kind),
            revision: row.revision,
            bindingCount: row.bindings.length,
            freshness,
            latestRevision: latestRow ? toWorkspaceRevisionSummary(latestRow) : null,
            refreshPolicy: parseWorkspaceRefreshPolicy(row.refreshPolicyJson),
            activeGeneration: toActiveWorkspaceGeneration(row.id, activeRun),
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            bindings: row.bindings.map((binding) => {
                const targetType = binding.targetType as WorkspaceBindingTargetType;
                const meta = displayMeta.get(`${targetType}:${binding.targetId}`);
                return {
                    id: binding.id,
                    targetType,
                    targetId: binding.targetId,
                    isPrimaryAnchor: binding.isPrimaryAnchor,
                    position: binding.position,
                    targetTitle: meta?.title ?? null,
                    targetAvailable: meta?.available ?? false,
                    createdAt: binding.createdAt.toISOString(),
                };
            }),
            currentRevision: latestRow ? toWorkspaceRevisionDetail(latestRow) : null,
            revisions: row.revisions.map(toWorkspaceRevisionSummary),
            interactionState: toWorkspaceInteractionState(row.id, row.createdAt, row.interactionState),
        });
    }

    async createWorkspace(input: CreateWorkspaceCommand): Promise<WorkspaceDetail> {
        const canonicalBindings = await this.canonicalizeBindings(input.bindings ?? []);
        const created = await this.prisma.$transaction(async (tx) => {
            const workspace = await tx.workspace.create({
                data: {
                    title: input.title.trim(),
                    description: input.description ?? "",
                    kind: input.kind,
                    revision: 1,
                    refreshPolicyJson: serializeWorkspaceRefreshPolicy(input.refreshPolicy),
                },
            });
            if (canonicalBindings.length > 0) {
                await tx.workspaceInputBinding.createMany({
                    data: canonicalBindings.map((binding, index) => ({
                        workspaceId: workspace.id,
                        targetType: binding.targetType,
                        targetId: binding.targetId,
                        isPrimaryAnchor: binding.isPrimaryAnchor,
                        position: index,
                    })),
                });
            }
            await tx.workspaceInteractionState.create({
                data: {
                    workspaceId: workspace.id,
                    schemaVersion: 1,
                    revision: 1,
                    stateJson: JSON.stringify({ notes: "", checklist: [] }),
                },
            });
            await appendDomainEventRaw(tx, {
                type: "workspace.created.v1",
                aggregateType: "Workspace",
                aggregateId: workspace.id,
                payload: { workspaceId: workspace.id, title: workspace.title, kind: workspace.kind },
            });
            return workspace;
        });

        return this.getWorkspace(created.id);
    }

    async updateWorkspace(workspaceId: string, input: UpdateWorkspaceCommand): Promise<WorkspaceDetail> {
        await this.prisma.$transaction(async (tx) => {
            const updated = await tx.workspace.updateMany({
                where: { id: workspaceId, deletedAt: null, revision: input.expectedRevision },
                data: {
                    revision: { increment: 1 },
                    ...(input.title === undefined ? {} : { title: input.title.trim() }),
                    ...(input.description === undefined ? {} : { description: input.description }),
                    ...(input.kind === undefined ? {} : { kind: input.kind }),
                    ...(input.refreshPolicy === undefined
                        ? {}
                        : { refreshPolicyJson: serializeWorkspaceRefreshPolicy(input.refreshPolicy) }),
                },
            });
            if (updated.count === 0) {
                const existing = await tx.workspace.findFirst({
                    where: { id: workspaceId, deletedAt: null },
                    select: { id: true },
                });
                if (!existing) {
                    throw new WorkspaceNotFoundError(workspaceId);
                }
                throw new WorkspaceRevisionConflictError(workspaceId);
            }
            await appendDomainEventRaw(tx, {
                type: "workspace.updated.v1",
                aggregateType: "Workspace",
                aggregateId: workspaceId,
                payload: { workspaceId, expectedRevision: input.expectedRevision },
            });
        });

        return this.getWorkspace(workspaceId);
    }

    async deleteWorkspace(workspaceId: string): Promise<WorkspaceCommandAck> {
        await this.prisma.$transaction(async (tx) => {
            const workspace = await tx.workspace.findFirst({
                where: { id: workspaceId, deletedAt: null },
                select: { id: true, activeRunId: true },
            });
            if (!workspace) {
                throw new WorkspaceNotFoundError(workspaceId);
            }
            if (workspace.activeRunId) {
                const activeRun = await tx.workflowRun.findUnique({
                    where: { id: workspace.activeRunId },
                    select: { status: true },
                });
                if (activeRun && !TERMINAL_RUN_STATUSES.has(activeRun.status)) {
                    throw new WorkspaceConflictError("工作区有正在进行的生成任务，请先取消后再删除。");
                }
            }
            const deleted = await tx.workspace.updateMany({
                where: { id: workspaceId, deletedAt: null },
                data: { deletedAt: new Date() },
            });
            if (deleted.count !== 1) {
                throw new WorkspaceNotFoundError(workspaceId);
            }
            await appendDomainEventRaw(tx, {
                type: "workspace.deleted.v1",
                aggregateType: "Workspace",
                aggregateId: workspaceId,
                payload: { workspaceId },
            });
        });

        return workspaceCommandAckSchema.parse({ ok: true, workspaceId });
    }

    async replaceWorkspaceBindings(
        workspaceId: string,
        input: ReplaceWorkspaceBindingsCommand,
    ): Promise<WorkspaceDetail> {
        const canonicalBindings = await this.canonicalizeBindings(input.bindings);
        await this.prisma.$transaction(async (tx) => {
            const updated = await tx.workspace.updateMany({
                where: { id: workspaceId, deletedAt: null, revision: input.expectedRevision },
                data: { revision: { increment: 1 } },
            });
            if (updated.count === 0) {
                const existing = await tx.workspace.findFirst({
                    where: { id: workspaceId, deletedAt: null },
                    select: { id: true },
                });
                if (!existing) {
                    throw new WorkspaceNotFoundError(workspaceId);
                }
                throw new WorkspaceRevisionConflictError(workspaceId);
            }
            await tx.workspaceInputBinding.deleteMany({ where: { workspaceId } });
            if (canonicalBindings.length > 0) {
                await tx.workspaceInputBinding.createMany({
                    data: canonicalBindings.map((binding, index) => ({
                        workspaceId,
                        targetType: binding.targetType,
                        targetId: binding.targetId,
                        isPrimaryAnchor: binding.isPrimaryAnchor,
                        position: index,
                    })),
                });
            }
            await appendDomainEventRaw(tx, {
                type: "workspace.updated.v1",
                aggregateType: "Workspace",
                aggregateId: workspaceId,
                payload: { workspaceId, bindingCount: canonicalBindings.length },
            });
        });

        return this.getWorkspace(workspaceId);
    }

    async updateInteractionState(
        workspaceId: string,
        input: UpdateWorkspaceInteractionStateCommand,
    ): Promise<WorkspaceInteractionState> {
        const stateJson = JSON.stringify({
            notes: input.notes,
            checklist: input.checklist,
        });

        const saved = await this.prisma.$transaction(async (tx) => {
            const workspace = await tx.workspace.findFirst({
                where: { id: workspaceId, deletedAt: null },
                select: { id: true },
            });
            if (!workspace) {
                throw new WorkspaceNotFoundError(workspaceId);
            }

            const existing = await tx.workspaceInteractionState.findUnique({
                where: { workspaceId },
            });
            if (!existing) {
                if (input.expectedRevision !== 0) {
                    throw new WorkspaceRevisionConflictError(workspaceId);
                }
                try {
                    await tx.workspaceInteractionState.create({
                        data: {
                            workspaceId,
                            schemaVersion: 1,
                            revision: 1,
                            stateJson,
                        },
                    });
                } catch (error) {
                    if (isUniqueConstraintError(error)) {
                        throw new WorkspaceRevisionConflictError(workspaceId);
                    }
                    throw error;
                }
            } else {
                const updated = await tx.workspaceInteractionState.updateMany({
                    where: { workspaceId, revision: input.expectedRevision },
                    data: { revision: { increment: 1 }, stateJson },
                });
                if (updated.count === 0) {
                    throw new WorkspaceRevisionConflictError(workspaceId);
                }
            }

            const row = await tx.workspaceInteractionState.findUniqueOrThrow({
                where: { workspaceId },
            });
            await appendDomainEventRaw(tx, {
                type: "workspace.interaction_updated.v1",
                aggregateType: "Workspace",
                aggregateId: workspaceId,
                payload: { workspaceId, revision: row.revision },
            });
            return row;
        });

        return workspaceInteractionStateSchema.parse({
            workspaceId,
            schemaVersion: 1,
            revision: saved.revision,
            notes: input.notes,
            checklist: input.checklist,
            updatedAt: saved.updatedAt.toISOString(),
        });
    }

    async listScheduledRefreshTargets(): Promise<readonly WorkspaceScheduledRefreshTarget[]> {
        const rows = await this.prisma.workspace.findMany({
            where: { deletedAt: null, refreshPolicyJson: { not: null } },
            orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
            include: {
                bindings: { orderBy: [{ isPrimaryAnchor: "desc" }, { position: "asc" }] },
                revisions: { orderBy: { revision: "desc" }, take: 1 },
                activeRun: { select: { status: true } },
                generationRequests: {
                    orderBy: { createdAt: "desc" },
                    take: 1,
                    include: {
                        workflowRun: { select: { finishedAt: true, createdAt: true } },
                    },
                },
            },
        });

        const targets: WorkspaceScheduledRefreshTarget[] = [];
        for (const row of rows) {
            const policy = parseWorkspaceRefreshPolicy(row.refreshPolicyJson);
            if (!policy || !policy.enabled) {
                continue;
            }
            const freshness = await this.computeFreshness(row.bindings, row.revisions[0] ?? null);
            const latestRun = row.generationRequests[0]?.workflowRun ?? null;
            targets.push({
                workspaceId: row.id,
                intervalMs: policy.intervalMs,
                onlyWhenStale: policy.onlyWhenStale,
                freshness,
                hasActiveRun: Boolean(row.activeRun && !TERMINAL_RUN_STATUSES.has(row.activeRun.status)),
                bindingCount: row.bindings.length,
                lastRunAt: latestRun ? (latestRun.finishedAt ?? latestRun.createdAt).toISOString() : null,
            });
        }
        return targets;
    }

    private async canonicalizeBindings(
        bindings: readonly { targetType: WorkspaceBindingTargetType; targetId: string; isPrimaryAnchor?: boolean }[],
    ): Promise<CanonicalBindingInput[]> {
        const resolved: CanonicalBindingInput[] = [];
        const seen = new Set<string>();
        for (const binding of bindings) {
            const canonicalId = await this.targetResolver.resolveCanonicalTarget(
                binding.targetType,
                binding.targetId,
            );
            const key = `${binding.targetType}:${canonicalId}`;
            if (seen.has(key)) {
                throw new WorkspaceConflictError("工作区输入来源不能重复。");
            }
            seen.add(key);
            resolved.push({
                targetType: binding.targetType,
                targetId: canonicalId,
                isPrimaryAnchor: binding.isPrimaryAnchor ?? false,
            });
        }
        return resolved;
    }

    private async computeFreshness(
        bindings: readonly WorkspaceInputBinding[],
        latestRevision: WorkspaceArtifactRevision | null,
    ): Promise<WorkspaceFreshness> {
        if (!latestRevision) {
            return "never_generated";
        }
        const latestInput = workspaceInputProjectionSchema.safeParse(JSON.parse(latestRevision.inputJson));
        if (!latestInput.success) {
            return "stale";
        }
        const ordered = [...bindings].sort((left, right) => {
            const primaryDiff = Number(right.isPrimaryAnchor) - Number(left.isPrimaryAnchor);
            return primaryDiff !== 0 ? primaryDiff : left.position - right.position;
        });
        if (ordered.length !== latestInput.data.bindings.length) {
            return "stale";
        }
        for (let index = 0; index < ordered.length; index += 1) {
            const current = ordered[index]!;
            const prev = latestInput.data.bindings[index]!;
            if (
                current.targetType !== prev.targetType
                || current.targetId !== prev.targetId
                || current.isPrimaryAnchor !== prev.isPrimaryAnchor
            ) {
                return "stale";
            }
        }

        const expandedIds = await this.targetResolver.expandBindingStoryIds(
            ordered.map((binding) => ({
                targetType: binding.targetType as WorkspaceBindingTargetType,
                targetId: binding.targetId,
                isPrimaryAnchor: binding.isPrimaryAnchor,
            })),
            workspaceLimits.maxStories,
        );
        const currentStoryIds = expandedIds.slice(0, workspaceLimits.maxStories);
        const storyRows = currentStoryIds.length === 0
            ? []
            : await this.prisma.story.findMany({
                where: { id: { in: currentStoryIds } },
                select: { id: true, currentRevisionId: true },
            });
        const revisionByStoryId = new Map(storyRows.map((story) => [story.id, story.currentRevisionId]));
        const currentCoverage = currentStoryIds.flatMap((storyId) => {
            const revisionId = revisionByStoryId.get(storyId);
            return revisionId ? [{ storyId, storyRevisionId: revisionId }] : [];
        });
        if (currentCoverage.length !== latestInput.data.stories.length) {
            return "stale";
        }
        for (let index = 0; index < currentCoverage.length; index += 1) {
            const current = currentCoverage[index]!;
            const prev = latestInput.data.stories[index]!;
            if (
                current.storyId !== prev.storyId
                || current.storyRevisionId !== prev.storyRevisionId
            ) {
                return "stale";
            }
        }
        return "up_to_date";
    }
}
