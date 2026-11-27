import type { IngestTriggerKind } from "@cosmos/api-views";
import type { NormalizedIngestItem } from "@cosmos/plugin-sdk";
import type { PersistIngestItemResult } from "../../../shared/primitives/index.js";
import type { TransactionContext } from "../../../shared/storage/index.js";
import type { ContentDraft } from "../application/content-normalizer.js";
import type { StagedIngestBlobs } from "../application/ingest-blob-staging.js";

export type PrepareIngestResult =
    | { kind: "idempotent"; result: PersistIngestItemResult }
    | { kind: "duplicate_in_run"; result: PersistIngestItemResult }
    | { kind: "unchanged"; result: PersistIngestItemResult }
    | {
        kind: "write";
        observationId: string;
        entryId: string;
        existingEntry: boolean;
        existingStoryId: string | null;
        revisionId: string;
        metricsJson: string | null;
    };

/** content 暴露给上层入库编排的事务内入库端口（Observation/Entry/EntryRevision/Asset/ContentRepresentation/entry_search）。 */
export interface ContentIngestPort {
    prepareAndStageEntry(
        tx: TransactionContext,
        input: {
            sourceId: string;
            runId: string | null;
            workflowRunId?: string;
            triggerKind?: IngestTriggerKind;
            ingestCommandId?: string;
            item: NormalizedIngestItem;
            stagedBlobs: StagedIngestBlobs;
        },
    ): Promise<PrepareIngestResult>;
    finalizeIngestedEntry(
        tx: TransactionContext,
        input: {
            observationId: string;
            entryId: string;
            existingEntry: boolean;
            revisionId: string;
            storyId: string;
            metricsJson: string | null;
            ingestCommandId?: string;
            item: NormalizedIngestItem;
            contentDraft?: ContentDraft;
            stagedBlobs: StagedIngestBlobs;
        },
    ): Promise<PersistIngestItemResult>;
}

/** content 暴露给 story 的跨模块事务写入端口：只在事务内改写 Entry.storyId。 */
export interface EntryStoryAssignmentWriterPort {
    assignEntryToStory(tx: TransactionContext, entryId: string, storyId: string): Promise<void>;
    reassignEntriesByStory(tx: TransactionContext, obsoleteStoryId: string, canonicalStoryId: string): Promise<void>;
    reassignEntriesByIds(tx: TransactionContext, entryIds: readonly string[], successorStoryId: string): Promise<void>;
}
