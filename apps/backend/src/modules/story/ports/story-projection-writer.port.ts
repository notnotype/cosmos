import type { NormalizedIngestItem } from "@cosmos/plugin-sdk";
import type { TransactionContext } from "../../../shared/storage/index.js";

/** story 暴露给上层入库编排的事务内 Story 投影端口（Story / StoryRevision）。 */
export interface StoryProjectionWriterPort {
    projectIngestedEntry(
        tx: TransactionContext,
        input: {
            entryId: string;
            revisionId: string;
            existingStoryId: string | null;
            runId: string | null;
            workflowRunId?: string;
            item: NormalizedIngestItem;
        },
    ): Promise<{ storyId: string }>;
}
