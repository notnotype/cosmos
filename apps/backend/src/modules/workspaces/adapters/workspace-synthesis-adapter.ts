import { z } from "zod";
import {
    deepReadErrorCodeSchema,
    workspaceGenerationSchema,
    workspaceInputProjectionSchema,
    workspaceKindSchema,
    workspaceRevisionDetailSchema,
    type WorkspaceBindingTargetType,
    type WorkspaceGeneration,
    type WorkspaceRevisionDetail,
} from "@cosmos/api-views";
import type { Prisma, PrismaClient, WorkspaceArtifactRevision } from "@prisma/client";
import {
    WorkflowHostConflictError,
    appendDomainEventRaw,
    assertWorkflowActionFence,
    cancelWorkflowRunInTransaction,
    createWorkflowEnvelopeInTransaction,
    type WorkflowEnvelope,
} from "../../workflow/index.js";
import { WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES } from "../application/workspace-synthesis-workflow.js";
import type {
    EnqueueWorkspaceSynthesisInput,
    PublishWorkspaceRevisionInput,
    WorkspacePreparationSnapshot,
    WorkspaceSynthesisStorePort,
} from "../ports/workspaces-store.port.js";
import { toWorkspaceRevisionDetail } from "./workspace-projection.js";
import {
    FENCE_FAILURES,
    PUBLIC_FAILURE_CODES,
    SlotRace,
    TERMINAL_STATUSES,
    WORKFLOW_DEFINITION_KEY,
    checkedRepo,
    computeContentHash,
    errorCodeOf,
    failRepo,
    prepareRevisionPayload,
    safeStorage,
    snapshotOf,
    toWorkflowEnvelope,
    validateNewRun,
    validateReplayIdentity,
} from "./workspace-synthesis-support.js";

export { WorkspaceSynthesisRepositoryError } from "./workspace-synthesis-support.js";

export class PrismaWorkspaceSynthesisAdapter implements WorkspaceSynthesisStorePort {
    constructor(private readonly prisma: PrismaClient) {}

    async readWorkspaceForPreparation(workspaceId: string): Promise<WorkspacePreparationSnapshot | null> {
        return safeStorage(async () => {
            const row = await this.prisma.workspace.findFirst({
                where: { id: workspaceId, deletedAt: null },
                include: {
                    bindings: { orderBy: [{ isPrimaryAnchor: "desc" }, { position: "asc" }] },
                },
            });
            if (!row) {
                return null;
            }
            return {
                id: row.id,
                title: row.title,
                description: row.description,
                kind: workspaceKindSchema.parse(row.kind),
                bindings: row.bindings.map((binding) => ({
                    targetType: binding.targetType as WorkspaceBindingTargetType,
                    targetId: binding.targetId,
                    isPrimaryAnchor: binding.isPrimaryAnchor,
                })),
            };
        });
    }

    async findWorkspaceGenerationRequest(
        idempotencyKey: string,
    ): Promise<{ workspaceId: string; requestHash: string; run: WorkflowEnvelope } | null> {
        return safeStorage(async () => {
            const request = await this.prisma.workspaceGenerationRequest.findUnique({
                where: { idempotencyKey },
                select: { workspaceId: true, requestHash: true, workflowRunId: true },
            });
            if (!request) {
                return null;
            }
            const run = await this.prisma.workflowRun.findUnique({ where: { id: request.workflowRunId } });
            if (
                !run
                || run.idempotencyKey !== idempotencyKey
                || run.definitionKey !== WORKFLOW_DEFINITION_KEY
                || run.definitionVersion !== "1"
            ) {
                failRepo("conflict");
            }
            return {
                workspaceId: request.workspaceId,
                requestHash: request.requestHash,
                run: toWorkflowEnvelope(run),
            };
        });
    }

    async enqueueWorkspaceSynthesis(
        value: EnqueueWorkspaceSynthesisInput,
    ): Promise<{ run: WorkflowEnvelope; workspaceId: string; reused: boolean }> {
        validateReplayIdentity(value);
        if (!value.idempotencyKey) {
            failRepo("invalid_configuration");
        }
        const input = { ...value, idempotencyKey: value.idempotencyKey };
        return safeStorage(async () => {
            try {
                return await this.prisma.$transaction((tx) => this.enqueueTransaction(tx, input));
            } catch (error) {
                if (errorCodeOf(error) === "P2002") {
                    const winner = await this.workspaceReplay(this.prisma, input);
                    if (winner) {
                        return winner;
                    }
                    if (await this.prisma.workflowRun.findUnique({ where: { idempotencyKey: input.idempotencyKey } })) {
                        failRepo("conflict");
                    }
                    if (await this.prisma.workflowRun.findUnique({ where: { id: input.runId } })) {
                        failRepo("conflict");
                    }
                    failRepo("conflict");
                }
                throw error;
            }
        });
    }

    private async enqueueTransaction(
        tx: Prisma.TransactionClient,
        input: EnqueueWorkspaceSynthesisInput & { idempotencyKey: string },
    ) {
        const replay = await this.workspaceReplay(tx, input);
        if (replay) {
            return replay;
        }
        if (await tx.workflowRun.findUnique({ where: { idempotencyKey: input.idempotencyKey } })) {
            failRepo("conflict");
        }
        validateNewRun(input);

        const workspace = await tx.workspace.findFirst({
            where: { id: input.workspaceId, deletedAt: null },
        });
        if (!workspace) {
            failRepo("not_found");
        }
        if (workspace.activeRunId) {
            const active = await tx.workflowRun.findUnique({ where: { id: workspace.activeRunId } });
            if (active && !TERMINAL_STATUSES.includes(active.status)) {
                failRepo("conflict", "该工作区已有进行中的生成任务");
            }
            const cleared = await tx.workspace.updateMany({
                where: { id: workspace.id, activeRunId: workspace.activeRunId },
                data: { activeRunId: null, activeStartedAt: null },
            });
            if (cleared.count !== 1) {
                throw new SlotRace();
            }
        }

        const run = await createWorkflowEnvelopeInTransaction(tx, input);
        const claimed = await tx.workspace.updateMany({
            where: { id: workspace.id, deletedAt: null, activeRunId: null },
            data: { activeRunId: run.runId, activeStartedAt: new Date(run.createdAt) },
        });
        if (claimed.count !== 1) {
            throw new SlotRace();
        }
        await tx.workspaceGenerationRequest.create({
            data: {
                workspaceId: workspace.id,
                workflowRunId: run.runId,
                idempotencyKey: input.idempotencyKey,
                requestHash: input.requestHash,
            },
        });
        await appendDomainEventRaw(tx, {
            type: "workspace.generation_queued.v1",
            aggregateType: "Workspace",
            aggregateId: workspace.id,
            workflowRunId: run.runId,
            idempotencyKey: "workspace.generation_queued.v1",
            payload: { workspaceId: workspace.id, workflowRunId: run.runId },
        });
        return { run, workspaceId: workspace.id, reused: false };
    }

    private async workspaceReplay(
        tx: Prisma.TransactionClient,
        input: EnqueueWorkspaceSynthesisInput & { idempotencyKey: string },
    ) {
        const receipt = await tx.workspaceGenerationRequest.findUnique({
            where: { idempotencyKey: input.idempotencyKey },
        });
        if (!receipt) {
            return null;
        }
        if (receipt.requestHash !== input.requestHash || receipt.workspaceId !== input.workspaceId) {
            failRepo("conflict");
        }
        const run = await tx.workflowRun.findUnique({ where: { id: receipt.workflowRunId } });
        if (
            !run
            || run.idempotencyKey !== input.idempotencyKey
            || run.definitionKey !== input.definition.key
            || run.definitionVersion !== input.definition.version
            || run.manifestHash !== input.definition.manifestHash
        ) {
            failRepo("conflict");
        }
        if (snapshotOf(run).workspaceId !== input.workspaceId) {
            failRepo("conflict");
        }
        const workspace = await tx.workspace.findFirst({
            where: { id: input.workspaceId, deletedAt: null },
            select: { id: true },
        });
        if (!workspace) {
            failRepo("conflict");
        }
        return { run: toWorkflowEnvelope(run), workspaceId: workspace.id, reused: true };
    }

    async publishWorkspaceRevision(input: PublishWorkspaceRevisionInput): Promise<WorkspaceRevisionDetail> {
        return safeStorage(async () => {
            try {
                return await this.prisma.$transaction((tx) => this.publishTransaction(tx, input));
            } catch (error) {
                if (errorCodeOf(error) === "P2002") {
                    const winner = await this.prisma.workspaceArtifactRevision.findUnique({
                        where: { workflowRunId: input.workflowRunId },
                    });
                    if (winner) {
                        return this.replayPublication(winner, input);
                    }
                    failRepo("conflict");
                }
                throw error;
            }
        });
    }

    private replayPublication(
        row: WorkspaceArtifactRevision,
        input: PublishWorkspaceRevisionInput,
    ): WorkspaceRevisionDetail {
        const existing = checkedRepo(() => toWorkspaceRevisionDetail(row));
        const { customPage: _existingCustomPage, ...base } = existing;
        const renderMode = input.renderMode ?? "report";
        const proposed = checkedRepo(() =>
            workspaceRevisionDetailSchema.parse({
                ...base,
                renderMode,
                headline: input.headline,
                sections: renderMode === "report" ? input.sections : [],
                ...(renderMode === "custom_html" ? { customPage: input.customPage } : {}),
            }),
        );
        if (computeContentHash(proposed) !== row.contentHash) {
            failRepo("conflict");
        }
        return existing;
    }

    private async publishTransaction(
        tx: Prisma.TransactionClient,
        input: PublishWorkspaceRevisionInput,
    ): Promise<WorkspaceRevisionDetail> {
        const existing = await tx.workspaceArtifactRevision.findUnique({
            where: { workflowRunId: input.workflowRunId },
        });
        if (existing) {
            return this.replayPublication(existing, input);
        }

        const run = await tx.workflowRun.findUnique({ where: { id: input.workflowRunId } });
        if (!run) {
            failRepo("not_found");
        }
        const frozen = snapshotOf(run);
        const workspaceId = String(frozen.workspaceId);
        const receipt = await tx.workspaceGenerationRequest.findUnique({
            where: { workflowRunId: input.workflowRunId },
        });
        if (
            receipt?.workspaceId !== workspaceId
            || run.definitionKey !== WORKFLOW_DEFINITION_KEY
            || run.definitionVersion !== "1"
        ) {
            failRepo("conflict");
        }

        const workspace = await tx.workspace.findFirst({
            where: { id: workspaceId, deletedAt: null },
        });
        if (!workspace) {
            failRepo("not_found");
        }
        if (workspace.activeRunId !== input.workflowRunId) {
            failRepo("conflict");
        }

        try {
            await assertWorkflowActionFence(tx, input.fence, input.workflowRunId);
        } catch (error) {
            if (error instanceof Error && error.constructor === Error && FENCE_FAILURES[error.message]) {
                failRepo("conflict");
            }
            throw error;
        }

        const frozenInput = checkedRepo(() => workspaceInputProjectionSchema.parse(frozen.input));
        const prepared = prepareRevisionPayload(input, frozen.workspaceKind, frozenInput);

        const maximum = await tx.workspaceArtifactRevision.aggregate({
            where: { workspaceId },
            _max: { revision: true },
        });
        const nextRevision = (maximum._max.revision ?? 0) + 1;
        const createdAt = new Date();
        const detail = checkedRepo(() =>
            workspaceRevisionDetailSchema.parse({
                id: "placeholder",
                revision: nextRevision,
                renderMode: prepared.renderMode,
                headline: input.headline,
                sections: prepared.sections,
                ...(prepared.customPage === undefined ? {} : { customPage: prepared.customPage }),
                input: frozenInput,
                producer: "agent",
                producerVersion: input.producerVersion,
                provider: input.provider,
                model: input.model,
                ...(input.usage === undefined ? {} : { usage: input.usage }),
                ...(input.cost === undefined ? {} : { cost: input.cost }),
                workflowRunId: input.workflowRunId,
                createdAt: createdAt.toISOString(),
            }),
        );
        const contentHash = computeContentHash(detail);

        const row = await tx.workspaceArtifactRevision.create({
            data: {
                workspaceId,
                revision: detail.revision,
                renderMode: prepared.renderMode,
                headline: detail.headline,
                sectionsJson: prepared.sectionsJson,
                customPayloadJson: prepared.customPayloadJson,
                htmlEntrySha256: prepared.htmlEntrySha256,
                inputJson: JSON.stringify(detail.input),
                contentHash,
                producer: detail.producer,
                producerVersion: detail.producerVersion,
                provider: detail.provider,
                model: detail.model,
                usageJson: detail.usage === undefined ? null : JSON.stringify(detail.usage),
                costJson: detail.cost === undefined ? null : JSON.stringify(detail.cost),
                workflowRunId: input.workflowRunId,
                createdAt,
            },
        });
        const cleared = await tx.workspace.updateMany({
            where: { id: workspaceId, activeRunId: input.workflowRunId },
            data: { activeRunId: null, activeStartedAt: null },
        });
        if (cleared.count !== 1) {
            failRepo("conflict");
        }
        await appendDomainEventRaw(tx, {
            type: "workspace.revision_published.v1",
            aggregateType: "Workspace",
            aggregateId: workspaceId,
            workflowRunId: input.workflowRunId,
            idempotencyKey: "workspace-artifact.publish@1",
            payload: {
                workspaceId,
                revisionId: row.id,
                revision: row.revision,
                contentHash: row.contentHash,
            },
        });
        return checkedRepo(() => toWorkspaceRevisionDetail(row));
    }

    async cancelWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkflowEnvelope> {
        return safeStorage(() =>
            this.prisma.$transaction(async (tx) => {
                const workspace = await tx.workspace.findFirst({
                    where: { id: workspaceId, deletedAt: null },
                    select: { id: true },
                });
                if (!workspace) {
                    failRepo("not_found");
                }
                const run = await tx.workflowRun.findUnique({ where: { id: runId } });
                if (!run || run.definitionKey !== WORKFLOW_DEFINITION_KEY || run.definitionVersion !== "1") {
                    failRepo("not_found");
                }
                if (snapshotOf(run).workspaceId !== workspaceId) {
                    failRepo("not_found");
                }
                const published = await tx.workspaceArtifactRevision.findUnique({
                    where: { workflowRunId: runId },
                    select: { id: true },
                });
                if (published) {
                    failRepo("conflict");
                }
                if (run.status === "cancelled") {
                    await tx.workspace.updateMany({
                        where: { id: workspaceId, activeRunId: runId },
                        data: { activeRunId: null, activeStartedAt: null },
                    });
                    return toWorkflowEnvelope(run);
                }
                if (run.status === "completed" || run.status === "failed") {
                    failRepo("conflict");
                }
                let cancelled: WorkflowEnvelope;
                try {
                    cancelled = await cancelWorkflowRunInTransaction(tx, { runId, reason: "用户取消" });
                } catch (error) {
                    if (error instanceof WorkflowHostConflictError) {
                        failRepo("conflict");
                    }
                    throw error;
                }
                await tx.workspace.updateMany({
                    where: { id: workspaceId, activeRunId: runId },
                    data: { activeRunId: null, activeStartedAt: null },
                });
                return cancelled;
            }),
        );
    }

    async getWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration> {
        return safeStorage(async () => {
            const workspace = await this.prisma.workspace.findFirst({
                where: { id: workspaceId, deletedAt: null },
                select: { id: true },
            });
            if (!workspace) {
                failRepo("not_found");
            }
            const run = await this.prisma.workflowRun.findUnique({ where: { id: runId } });
            if (!run || run.definitionKey !== WORKFLOW_DEFINITION_KEY || run.definitionVersion !== "1") {
                failRepo("not_found");
            }
            const frozen = snapshotOf(run);
            if (frozen.workspaceId !== workspaceId) {
                failRepo("not_found");
            }
            const publishedRow = await this.prisma.workspaceArtifactRevision.findUnique({
                where: { workflowRunId: runId },
            });
            if (publishedRow && publishedRow.workspaceId !== workspaceId) {
                failRepo("not_found");
            }
            const published = publishedRow ? checkedRepo(() => toWorkspaceRevisionDetail(publishedRow)) : null;
            const status = published
                ? "completed"
                : run.status === "completed"
                    ? "failed"
                    : run.status === "waiting"
                        ? "running"
                        : run.status;

            let errorCodeValue: z.infer<typeof deepReadErrorCodeSchema> | null = null;
            if (status === "failed") {
                const rawCode = await this.getWorkspaceWorkflowFailureCode(runId);
                const parsedCode = deepReadErrorCodeSchema.safeParse(rawCode);
                errorCodeValue = parsedCode.success ? parsedCode.data : "generation_failed";
            }

            return checkedRepo(() =>
                workspaceGenerationSchema.parse({
                    runId: run.id,
                    workspaceId,
                    status,
                    modelId: String(frozen.resolvedModelId),
                    publishedRevision: published?.revision ?? null,
                    provider: published?.provider ?? null,
                    model: published?.model ?? null,
                    ...(published?.usage === undefined ? {} : { usage: published.usage }),
                    ...(published?.cost === undefined ? {} : { cost: published.cost }),
                    errorCode: errorCodeValue,
                    createdAt: run.createdAt.toISOString(),
                    updatedAt: run.updatedAt.toISOString(),
                }),
            );
        });
    }

    async findWorkspaceRevisionByRun(
        runId: string,
    ): Promise<{ workspaceId: string; revision: WorkspaceRevisionDetail } | null> {
        return safeStorage(async () => {
            const row = await this.prisma.workspaceArtifactRevision.findUnique({
                where: { workflowRunId: runId },
                include: { workspace: { select: { deletedAt: true } } },
            });
            if (!row || row.workspace.deletedAt !== null) {
                return null;
            }
            return {
                workspaceId: row.workspaceId,
                revision: checkedRepo(() => toWorkspaceRevisionDetail(row)),
            };
        });
    }

    async getWorkspaceRevision(workspaceId: string, revision: number): Promise<WorkspaceRevisionDetail> {
        return safeStorage(async () => {
            const workspace = await this.prisma.workspace.findFirst({
                where: { id: workspaceId, deletedAt: null },
                select: { id: true },
            });
            if (!workspace) {
                failRepo("not_found");
            }
            const row = await this.prisma.workspaceArtifactRevision.findUnique({
                where: { workspaceId_revision: { workspaceId, revision } },
            });
            if (!row) {
                failRepo("not_found");
            }
            return checkedRepo(() => toWorkspaceRevisionDetail(row));
        });
    }

    async getWorkspaceWorkflowFailureCode(runId: string): Promise<string | null> {
        return safeStorage(async () => {
            const job = await this.prisma.job.findFirst({
                where: {
                    workflowRunId: runId,
                    kind: "workflow-activity",
                    status: "failed_terminal",
                    workflowRun: { definitionKey: WORKFLOW_DEFINITION_KEY },
                },
                select: { errorCode: true },
                orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
            });
            if (job) {
                return job.errorCode && PUBLIC_FAILURE_CODES[job.errorCode] ? job.errorCode : null;
            }
            const run = await this.prisma.workflowRun.findFirst({
                where: { id: runId, definitionKey: WORKFLOW_DEFINITION_KEY, status: "failed" },
                select: { errorMessage: true },
            });
            if (run?.errorMessage === WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES.budget_exhausted) {
                return "budget_exhausted";
            }
            if (run?.errorMessage === WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES.malformed_payload) {
                return "malformed_payload";
            }
            return null;
        });
    }
}
