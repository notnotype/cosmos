import type { HttpCosmosClient } from "@cosmos/api-views";

/**
 * 整理域 View 需要的读命令面。由页面（组合根）注入，View 自己不持有客户端单例。
 */
export type OrganizeClient = Pick<
    HttpCosmosClient,
    | "listAnnotations"
    | "deleteAnnotation"
    | "listCollections"
    | "collection"
    | "createCollection"
    | "deleteCollection"
    | "removeCollectionItem"
    | "updateCollection"
    | "listFavorites"
    | "unsetFavorite"
    | "listLabels"
    | "label"
    | "createLabel"
    | "deleteLabel"
    | "updateLabel"
    | "listSavedViews"
    | "deleteSavedView"
    | "listDeepReadArtifacts"
    | "listStoryAgentCandidatesGlobal"
    | "decideStoryAgentCandidate"
    | "ensureDefaultBoard"
    | "pinSpotlight"
>;
