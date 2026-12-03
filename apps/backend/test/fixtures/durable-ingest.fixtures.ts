import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IngestTriggerEvidence, IngestTriggerKind } from "@cosmos/api-views";
import type { ConnectorResolver, IngestConnector, LoggerPort } from "@cosmos/plugin-sdk";
import { z } from "zod";
import { WorkflowValueCodec } from "@notnotype/nb-workflow";
import {
    FileBlobStore,
    IngestWorkflowControlService,
    type MediaAcquirer,
    type MediaRetrier,
    type PrismaCosmosRepository,
    type WorkflowEnvelope,
    type WorkflowRunStatus,
} from "../../src/composition/index.js";
import { createWorkflowHost } from "../../src/worker/workflow-host.js";
import {
    createIngestActions,
    createIngestWorkflowDefinition,
    type IngestActionOptions,
    type WorkflowBlobStore,
} from "../../src/worker/workflow-ingest.js";

export interface DurableIngestRunSummary {
    runId: string;
    status: WorkflowRunStatus;
    error: string | null;
    itemCount: number;
    createdEntryCount: number;
    revisedEntryCount: number;
    duplicateObservationCount: number;
    nextCursor: string | null;
    checkpointRevision: number;
    checkpointCommitted: boolean;
}

export interface RunIngestWorkflowOnceOptions {
    sourceId: string;
    connector: IngestConnector | ConnectorResolver;
    mediaAcquirer?: MediaAcquirer;
    mediaRetrier?: MediaRetrier;
    ingestBlobs?: WorkflowBlobStore;
    connectorState?: IngestActionOptions["connectorState"];
    knowledgeEnqueuer?: IngestActionOptions["knowledgeEnqueuer"];
    logger?: LoggerPort;
    triggerKind?: IngestTriggerKind;
    triggerEvidence?: IngestTriggerEvidence;
    idempotencyKey?: string;
    allowFailure?: boolean;
    now?: () => Date;
    leaseMs?: number;
    maxIterations?: number;
}

export async function runIngestWorkflowOnce(
    repository: PrismaCosmosRepository,
    options: RunIngestWorkflowOnceOptions,
): Promise<DurableIngestRunSummary> {
    const valueStoreRoot = await mkdtemp(join(tmpdir(), "cosmos-durable-ingest-values-"));
    try {
        const valueBlobs = new FileBlobStore({ root: valueStoreRoot });
        const connectorOption = options.connector;
        const resolveConnector: ConnectorResolver = typeof connectorOption === "function"
            ? connectorOption
            : () => connectorOption;
        const composition = createWorkflowHost({
            prisma: repository.prisma,
            blobs: valueBlobs,
            definitions: [createIngestWorkflowDefinition()],
            actions: createIngestActions({
                resolveConnector,
                blobs: options.ingestBlobs ?? repository.blobs,
                domain: repository,
                unchangedItems: repository,
                mediaAcquirer: options.mediaAcquirer,
                mediaRetrier: options.mediaRetrier,
                retryCandidates: options.mediaRetrier ? repository : undefined,
                connectorState: options.connectorState,
                knowledgeEnqueuer: options.knowledgeEnqueuer,
                logger: options.logger,
            }),
            owner: "durable-ingest-fixture",
            leaseMs: options.leaseMs ?? 60_000,
            logger: options.logger,
            now: options.now,
        });
        const control = new IngestWorkflowControlService({
            store: composition.store,
            getSourceExecutionSnapshot: async (sourceId) => (
                await repository.getSource(sourceId) ?? null
            ),
            getCheckpointSnapshot: (planId) => repository.getCheckpointSnapshot(planId),
        });
        const queued = await control.enqueue({
            sourceId: options.sourceId,
            triggerKind: options.triggerKind ?? "manual",
            idempotencyKey: options.idempotencyKey ?? `durable-ingest-${randomUUID()}`,
            ...(options.triggerEvidence ? { triggerEvidence: options.triggerEvidence } : {}),
        });
        const maxIterations = options.maxIterations ?? 120;
        let terminalEnvelope: WorkflowEnvelope | null = null;
        for (let iteration = 0; iteration < maxIterations; iteration += 1) {
            await composition.runLane.pollOnce({ runId: queued.runId });
            await composition.activityWorker.pollOnce();
            await composition.completionDispatcher.pollOnce();
            const current = await composition.store.loadWorkflowEnvelope(queued.runId);
            if (
                current
                && (current.status === "completed"
                    || current.status === "failed"
                    || current.status === "cancelled")
            ) {
                terminalEnvelope = current;
                break;
            }
        }
        if (!terminalEnvelope) {
            throw new Error(
                `Durable ingest workflow ${queued.runId} did not reach a terminal state within ${maxIterations} iterations.`,
            );
        }
        const state = await composition.backend.loadRun(terminalEnvelope.runId);
        let error = state?.error ?? null;
        if (error === null && terminalEnvelope.status !== "completed") {
            const row = await repository.prisma.workflowRun.findUnique({
                where: { id: terminalEnvelope.runId },
                select: { errorMessage: true },
            });
            error = row?.errorMessage ?? null;
        }
        if (!options.allowFailure && terminalEnvelope.status !== "completed") {
            throw new Error(
                `Durable ingest workflow ${terminalEnvelope.runId} ${terminalEnvelope.status}: ${error ?? terminalEnvelope.status}`,
            );
        }
        const parsedOutput = state?.result
            ? ingestWorkflowOutputSchema.safeParse(
                await new WorkflowValueCodec(composition.values).decode(state.result),
            )
            : null;
        const output = parsedOutput?.success ? parsedOutput.data : null;
        return {
            runId: terminalEnvelope.runId,
            status: terminalEnvelope.status,
            error,
            itemCount: output?.itemCount ?? 0,
            createdEntryCount: output?.createdEntryCount ?? 0,
            revisedEntryCount: output?.revisedEntryCount ?? 0,
            duplicateObservationCount: output?.duplicateObservationCount ?? 0,
            nextCursor: output?.nextCursor ?? null,
            checkpointRevision: output?.checkpointRevision ?? 0,
            checkpointCommitted: output?.checkpointCommitted ?? false,
        };
    } finally {
        await rm(valueStoreRoot, { recursive: true, force: true });
    }
}

const ingestWorkflowOutputSchema = z.object({
    itemCount: z.number().int().nonnegative(),
    createdEntryCount: z.number().int().nonnegative(),
    revisedEntryCount: z.number().int().nonnegative(),
    duplicateObservationCount: z.number().int().nonnegative(),
    nextCursor: z.string().nullable(),
    checkpointRevision: z.number().int().nonnegative(),
    checkpointCommitted: z.boolean(),
});
