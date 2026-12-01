import type { JsonValue, WorkflowDefinition } from "@notnotype/nb-workflow";
import { z } from "zod";
import {
    ingestTriggerEvidenceSchema,
    ingestTriggerKindSchema,
    sourceExecutionSnapshotSchema,
    type IngestTriggerKind,
    type KnowledgeEnqueuePostIngestInput,
    type KnowledgeEnqueuePostIngestOutput,
    type SourceCheckpointOutput,
    type SourceExecutionSnapshot,
} from "@cosmos/api-views";
import type {
    ConnectorResolver,
    ConnectorStateHandle,
    LoggerPort,
    NormalizedIngestItem,
} from "@cosmos/plugin-sdk";
import type {
    ContentDraft,
    MediaAcquirer,
    MediaRetrier,
    MediaRetryOutcome,
    StagedIngestBlobs,
} from "../modules/content/index.js";
import type { HostActionExecutionFence } from "../modules/workflow/index.js";
import type { CosmosRepository } from "../composition/repository-port.js";
import type { PersistIngestItemResult } from "../shared/primitives/index.js";

export const ingestWorkflowReference = "cosmos.ingest@1" as const;
export const ingestFetchActionReference = "source.fetch@1" as const;
export const ingestPersistActionReference = "library.ingest@1" as const;
export const ingestCheckpointActionReference = "collection-plan.checkpoint@1" as const;
export const ingestMediaRetryFetchActionReference = "media.retry.fetch@1" as const;
export const ingestMediaRetryApplyActionReference = "media.retry.apply@1" as const;
export const ingestKnowledgeEnqueueActionReference = "knowledge.enqueue-post-ingest@1" as const;

export { ingestWorkflowManifestHash } from "../modules/workflow/index.js";
export const ingestFetchActionManifestHash = "builtin:source.fetch@1:source-snapshot-v1";
export const ingestPersistActionManifestHash = "builtin:library.ingest@1";
export const ingestCheckpointActionManifestHash = "builtin:collection-plan.checkpoint@1:cas-v1";
export const ingestMediaRetryFetchActionManifestHash = "builtin:media.retry.fetch@1";
export const ingestMediaRetryApplyActionManifestHash = "builtin:media.retry.apply@1";
export const ingestKnowledgeEnqueueActionManifestHash = "builtin:knowledge.enqueue-post-ingest@1";

export const ingestWorkflowInputSchema = z.object({
    source: sourceExecutionSnapshotSchema,
    cursor: z.string().nullable(),
    checkpointRevision: z.number().int().nonnegative(),
    triggerKind: ingestTriggerKindSchema,
    /** 触发原因（AUT-004）；与入队快照同形，workflow 读得到但不依赖它。 */
    triggerEvidence: ingestTriggerEvidenceSchema.optional(),
});
export type IngestWorkflowInput = z.infer<typeof ingestWorkflowInputSchema>;

export interface IngestWorkflowOutput {
    itemCount: number;
    createdEntryCount: number;
    revisedEntryCount: number;
    duplicateObservationCount: number;
    mediaRetryCandidateCount: number;
    mediaRetryAppliedCount: number;
    nextCursor: string | null;
    checkpointRevision: number;
    checkpointCommitted: boolean;
    knowledgeEnqueuedCount?: number;
    knowledgeStatus?: KnowledgeEnqueuePostIngestOutput["status"];
}

export interface WorkflowBlobStore {
    put(
        content: Uint8Array,
        options?: { mimeType?: string | null },
    ): Promise<{
        key: string;
        hash: string;
        byteSize: number;
        mimeType: string | null;
    }>;
    read(key: string): Promise<Uint8Array>;
}

export interface WorkflowIngestDomainPort {
    persistWorkflowIngestItem(input: {
        sourceId: string;
        workflowRunId: string;
        triggerKind: IngestTriggerKind;
        item: NormalizedIngestItem;
        contentDraft?: ContentDraft;
        stagedBlobs?: StagedIngestBlobs;
        fence: HostActionExecutionFence;
        idempotencyKey: string;
    }): Promise<PersistIngestItemResult>;
    setWorkflowIngestCheckpoint(input: {
        planId: string;
        workflowRunId: string;
        cursor: string | null;
        expectedRevision: number;
        itemCount: number;
        fence: HostActionExecutionFence;
        idempotencyKey: string;
    }): Promise<SourceCheckpointOutput>;
    /** Apply one retry outcome to a stored Asset row (ADR-0015 decision 4). */
    applyMediaRetryOutcome(input: {
        workflowRunId: string;
        fence: HostActionExecutionFence;
        outcome: MediaRetryOutcome;
        expectedAttemptCount: number;
    }): Promise<boolean>;
}

export interface IngestActionOptions {
    resolveConnector: ConnectorResolver;
    blobs: WorkflowBlobStore;
    domain: WorkflowIngestDomainPort;
    unchangedItems: Pick<CosmosRepository, "listContentUnchangedItems">;
    mediaAcquirer?: MediaAcquirer;
    /** Retry pass over already-stored degraded Assets (ADR-0015). */
    mediaRetrier?: MediaRetrier;
    retryCandidates?: Pick<CosmosRepository, "listRetryableMediaAssets">;
    /**
     * 按来源解析出的连接器状态句柄（ADR-0017/0018，命名空间取自 manifest 的
     * `stateStoreNamespace`）。没接状态存储时为 undefined，连接器退化成无状态抓取。
     * 解析过程会登记抽屉归属（ADR-0026），所以允许返回 Promise。
     */
    connectorState?: (
        source: SourceExecutionSnapshot,
    ) => ConnectorStateHandle | undefined | Promise<ConnectorStateHandle | undefined>;
    knowledgeEnqueuer?: {
        enqueueForIngestRun(
            input: KnowledgeEnqueuePostIngestInput & {
                ingestWorkflowRunId: string;
                fence?: HostActionExecutionFence;
            },
        ): Promise<KnowledgeEnqueuePostIngestOutput>;
    };
    logger?: LoggerPort;
}

export const ingestRequiredActionReferences = [
    ingestFetchActionReference,
    ingestPersistActionReference,
    ingestMediaRetryFetchActionReference,
    ingestMediaRetryApplyActionReference,
    ingestCheckpointActionReference,
    ingestKnowledgeEnqueueActionReference,
] as const;

export type IngestWorkflowDefinition = WorkflowDefinition<JsonValue, JsonValue> & {
    inputSchema: typeof ingestWorkflowInputSchema;
    requiredActionRefs: typeof ingestRequiredActionReferences;
};


