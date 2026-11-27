import type { StoryDetail } from "@cosmos/api-views";
import type { TransactionContext } from "../../../shared/storage/index.js";

import type { EntityLinkProvenanceInput } from "../../../shared/primitives/index.js";
export type { EntityLinkProvenanceInput };

export interface EntityStoryReaderPort {
    resolveCanonicalStoryId(storyId: string): Promise<string | null>;
    getStoryDetail(storyId: string): Promise<StoryDetail | null>;
}

/** StoryEntity 表的跨模块事务写入端口（归属 entities，供 story 在 UnitOfWork 内调用）。 */
export interface StoryEntityLinkWriterPort {
    reassignStoryEntitiesForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void>;
    reassignEntitiesForSplit(
        tx: TransactionContext,
        input: {
            shellStoryId: string;
            entityIds: readonly string[];
            successorStoryId: string;
        },
    ): Promise<void>;
}
