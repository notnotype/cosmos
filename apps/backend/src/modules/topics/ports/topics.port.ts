import type { TransactionContext } from "../../../shared/storage/index.js";

export interface TopicStoryReaderPort {
    resolveCanonicalStoryId(storyId: string): Promise<string | null>;
}

export interface TopicStoryMembershipWriterPort {
    reassignStoryMembershipsForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void>;
    reassignMembershipsForSplit(
        tx: TransactionContext,
        input: {
            shellStoryId: string;
            topicIds: readonly string[];
            successorStoryId: string;
        },
    ): Promise<void>;
}
