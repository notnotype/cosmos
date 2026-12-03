import type { FavoriteTargetType, TargetType } from "../../../shared/primitives/index.js";
import type { TransactionContext } from "../../../shared/storage/index.js";

export interface OrganizeTargetReaderPort {
    resolveCanonicalStoryId(storyId: string): Promise<string | null>;
    resolveStoryCurrentRevisionId(storyId: string): Promise<{ storyId: string; currentRevisionId: string | null } | null>;
    resolveStoryCurrentRevisionIds(storyIds: readonly string[]): Promise<Map<string, { storyId: string; currentRevisionId: string | null }>>;
    resolveTargetId(targetType: TargetType | FavoriteTargetType, targetId: string): Promise<string>;
    resolveTargetTitles(rows: readonly { targetType: string; targetId: string }[]): Promise<Map<string, string | null>>;
}

export interface LoadedStoryUserState {
    sourceFavoriteId: string | null;
    sourceReadStateId: string | null;
    sourceLabelAssignments: readonly { id: string; labelId: string }[];
    sourceCollectionItems: readonly { id: string; collectionId: string }[];
    sourceAnnotationIds: readonly string[];
}

export interface StoryOrganizationMigrationCounts {
    favorite: { moved: number; deduped: number };
    readState: { moved: number; deduped: number };
    labelAssignments: { moved: number; deduped: number };
    collectionItems: { moved: number; deduped: number };
    annotations: { moved: number; deduped: number };
}

/** organize 暴露给 story 的跨模块事务写入端口（LabelAssignment / CollectionItem / Favorite / Annotation）。 */
export interface StoryOrganizationWriterPort {
    reassignStoryOrganizationForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void>;
    loadStoryUserStateForMigration(
        sourceStoryId: string,
        selection: {
            favorite: boolean;
            readState?: boolean;
            labelIds: readonly string[];
            collectionIds: readonly string[];
            annotationIds: readonly string[];
        },
    ): Promise<LoadedStoryUserState>;
    migrateStoryOrganizationState(
        tx: TransactionContext,
        input: {
            loaded: LoadedStoryUserState;
            targetStoryId: string;
        },
    ): Promise<StoryOrganizationMigrationCounts>;
}
