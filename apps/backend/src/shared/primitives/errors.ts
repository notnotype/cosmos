/** 域错误类型:NotFound / RevisionConflict / Merge|Split|Relation|Alias|NameConflict / Invalid。 */

import type {
    Annotation,
} from "@cosmos/api-views";

export class SourceNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(sourceId: string) {
        super(`Source not found: ${sourceId}`);
        this.name = "SourceNotFoundError";
    }
}

export class SourceRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(sourceId: string) {
        super(`Source revision conflict: ${sourceId}`);
        this.name = "SourceRevisionConflictError";
    }
}

export class ConnectionNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(connectionId: string) {
        super(`Connection not found: ${connectionId}`);
        this.name = "ConnectionNotFoundError";
    }
}

/**
 * 模型连接的期望版本对不上（API 0009）：两次换选同时提交时，后到的那个必须失败而不是
 * 覆盖前一个。外部平台连接没有版本命令，所以这个错误只由 `cosmos.agent` 的更新路径抛出。
 */
export class ConnectionVersionConflictError extends Error {
    readonly code = "version_conflict" as const;

    constructor(connectionId: string, expectedVersion: number) {
        super(`Connection version conflict: ${connectionId} (expected ${expectedVersion})`);
        this.name = "ConnectionVersionConflictError";
    }
}

/**
 * 模型连接的选择在当前状态下不成立：引用不存在的模型、模型所属 Provider 正在删除，
 * 或者连接还是 active 却把模型解除掉。它与「字段格式不对」不同，调用方要改的是选择
 * 或状态，不是重发同一个请求。
 */
export class InvalidModelSelectionError extends Error {
    readonly code = "invalid_model_selection" as const;

    constructor(message: string) {
        super(message);
        this.name = "InvalidModelSelectionError";
    }
}

export class CollectionPlanNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(planId: string) {
        super(`Collection plan not found: ${planId}`);
        this.name = "CollectionPlanNotFoundError";
    }
}

/**
 * 计划用自身 revision 做 CAS，与来源 revision 相互独立（ADR-0023 决策 2）：
 * 来源被编辑不该让计划的并发写通过或失败，反之亦然。
 */
export class CollectionPlanRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(planId: string) {
        super(`Collection plan revision conflict: ${planId}`);
        this.name = "CollectionPlanRevisionConflictError";
    }
}

/**
 * 连接器状态导入被拒绝（ADR-0026）：导出件含多个抽屉时不允许指定目标抽屉名，或者
 * 指定的目标抽屉在新环境没有归属登记——那说明没有计划的模板会算出这个名字，
 * 导进去没人会读。与 `conflict` 区分：请求本身不可满足，不是本地状态的问题。
 */
export class ConnectorStateImportRejectedError extends Error {
    readonly code = "validation" as const;

    constructor(message: string) {
        super(message);
        this.name = "ConnectorStateImportRejectedError";
    }
}

export class StoryNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(storyId: string) {
        super(`Story not found: ${storyId}`);
        this.name = "StoryNotFoundError";
    }
}

export class StoryRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(storyId: string) {
        super(`Story revision conflict: ${storyId}`);
        this.name = "StoryRevisionConflictError";
    }
}

export class StoryMergeConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "StoryMergeConflictError";
    }
}

export class StorySplitConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "StorySplitConflictError";
    }
}

/**
 * A Story subtype is not a writable registration of the target core kind
 * (ORG-013). Distinct from `conflict`: the request itself is invalid, not the
 * Story state.
 */
export class StorySubtypeInvalidError extends Error {
    readonly code = "validation" as const;

    constructor(message: string) {
        super(message);
        this.name = "StorySubtypeInvalidError";
    }
}

/**
 * A user-state migration names source/target Stories that are not in the same
 * split family, or names a row that is not currently on the source Story
 * (ADR-0020 decision 3).
 */
export class StoryUserStateMigrationConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "StoryUserStateMigrationConflictError";
    }
}

export class TopicNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(topicId: string) {
        super(`Topic not found: ${topicId}`);
        this.name = "TopicNotFoundError";
    }
}

export class TopicRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(topicId: string) {
        super(`Topic revision conflict: ${topicId}`);
        this.name = "TopicRevisionConflictError";
    }
}

export class TopicMergeConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "TopicMergeConflictError";
    }
}

export class TopicMembershipNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(message: string) {
        super(message);
        this.name = "TopicMembershipNotFoundError";
    }
}

export class EntityNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(entityId: string) {
        super(`Entity not found: ${entityId}`);
        this.name = "EntityNotFoundError";
    }
}

export class EntityRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(entityId: string) {
        super(`Entity revision conflict: ${entityId}`);
        this.name = "EntityRevisionConflictError";
    }
}

export class EntityRelationConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "EntityRelationConflictError";
    }
}

export class EntityAliasConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "EntityAliasConflictError";
    }
}

export class LabelNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(labelId: string) {
        super(`Label not found: ${labelId}`);
        this.name = "LabelNotFoundError";
    }
}

export class LabelConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "LabelConflictError";
    }
}

export class CollectionNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(collectionId: string) {
        super(`Collection not found: ${collectionId}`);
        this.name = "CollectionNotFoundError";
    }
}

export class EntryNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(entryId: string) {
        super(`Entry not found: ${entryId}`);
        this.name = "EntryNotFoundError";
    }
}

/**
 * An Entry cannot be linked to its own primary Story: `Entry.storyId` already
 * expresses that membership, and allowing both would blur "member" and
 * "evidence" (ADR-0011 decision 3).
 */
export class EntryStoryLinkConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(entryId: string, storyId: string) {
        super(`Entry ${entryId} already belongs to Story ${storyId}`);
        this.name = "EntryStoryLinkConflictError";
    }
}

/**
 * An Entry↔Entry relation cannot be written as asked: an Entry cannot be
 * related to itself, and two directed assertions pointing the opposite way
 * about the same pair would be two competing current meanings where ADR-0022
 * decision 2 allows only one. Symmetric reversals are not conflicts — they
 * normalize onto the same row.
 */
export class EntryRelationConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "EntryRelationConflictError";
    }
}

export class AnnotationNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(annotationId: string) {
        super(`Annotation not found: ${annotationId}`);
        this.name = "AnnotationNotFoundError";
    }
}

export class SavedViewNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(savedViewId: string) {
        super(`Saved view not found: ${savedViewId}`);
        this.name = "SavedViewNotFoundError";
    }
}

export class BoardNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(boardId: string) {
        super(`Board not found: ${boardId}`);
        this.name = "BoardNotFoundError";
    }
}

export class BoardNameConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(name: string) {
        super(`Board name already in use: ${name}`);
        this.name = "BoardNameConflictError";
    }
}

export class BoardSectionNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(sectionId: string) {
        super(`Board section not found: ${sectionId}`);
        this.name = "BoardSectionNotFoundError";
    }
}

export class BoardBlockNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(blockId: string) {
        super(`Board block not found: ${blockId}`);
        this.name = "BoardBlockNotFoundError";
    }
}

export class SpotlightPlacementNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(placementId: string) {
        super(`Spotlight placement not found: ${placementId}`);
        this.name = "SpotlightPlacementNotFoundError";
    }
}

export class ArtifactNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(artifactId: string) {
        super(`Artifact not found: ${artifactId}`);
        this.name = "ArtifactNotFoundError";
    }
}

export class WorkspaceNotFoundError extends Error {
    readonly code = "not_found" as const;

    constructor(workspaceId: string) {
        super(`Workspace not found: ${workspaceId}`);
        this.name = "WorkspaceNotFoundError";
    }
}

export class WorkspaceRevisionConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(workspaceId: string) {
        super(`Workspace revision conflict: ${workspaceId}`);
        this.name = "WorkspaceRevisionConflictError";
    }
}

export class WorkspaceConflictError extends Error {
    readonly code = "conflict" as const;

    constructor(message: string) {
        super(message);
        this.name = "WorkspaceConflictError";
    }
}

export class RunFinalizationError extends Error {
    constructor(cause: unknown) {
        super("Run finalization failed.", { cause });
        this.name = "RunFinalizationError";
    }
}
