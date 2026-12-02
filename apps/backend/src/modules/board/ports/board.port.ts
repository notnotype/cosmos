import type { TransactionContext } from "../../../shared/storage/index.js";

/** 组合根注入的只读多态目标解析端口，消除 board -> story/topics 编译依赖。 */
export interface BoardTargetReaderPort {
    resolveCanonicalStoryId(storyId: string): Promise<string | null>;
    resolveCanonicalTopicId(topicId: string): Promise<string | null>;
    loadSpotlightTargetTitle(targetType: string, targetId: string): Promise<string | null>;
    resolveArtifactTarget(artifactId: string): Promise<{ artifactId: string; storyId: string; title: string | null } | null>;
    loadArtifactSpotlightMetadata(artifactIds: readonly string[]): Promise<Map<string, { title: string | null; storyId: string }>>;
    resolveWorkspaceTarget(workspaceId: string): Promise<{ workspaceId: string; title: string } | null>;
    loadWorkspaceSpotlightMetadata(workspaceIds: readonly string[]): Promise<Map<string, { title: string }>>;
}

export interface SpotlightPlacementWriterPort {
    reassignTargetSpotlights(
        tx: TransactionContext,
        input: {
            targetType: "story" | "topic";
            obsoleteTargetId: string;
            canonicalTargetId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void>;
    loadStorySpotlightsForMigration(
        sourceStoryId: string,
        placementIds: readonly string[],
    ): Promise<readonly { id: string; boardId: string }[]>;
    migrateStorySpotlights(
        tx: TransactionContext,
        input: {
            sourcePlacements: readonly { id: string; boardId: string }[];
            targetStoryId: string;
        },
    ): Promise<{ moved: number; deduped: number }>;
}
