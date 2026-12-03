import type {
    Annotation,
    AnnotationList,
    BatchMarkStoriesReadResult,
    CollectionDetail,
    CollectionList,
    CollectionSummary,
    FavoriteList,
    LabelDetail,
    LabelItem,
    LabelList,
    ReadStateList,
    ReadStatusFilter,
    SavedView,
    SavedViewList,
    StoryReadStateSnapshot,
} from "@cosmos/api-views";
import type { FavoriteTargetType, TargetType } from "../../../shared/primitives/index.js";

export interface SavedViewConditionsInput {
    text?: string | null;
    sourceId?: string | null;
    publishedAfter?: string | null;
    publishedBefore?: string | null;
    labelIds?: readonly string[] | null;
    topicIds?: readonly string[] | null;
    readStatus?: ReadStatusFilter | null;
}

export interface OrganizeHttpPort {
    listLabels(): Promise<LabelList>;
    label(labelId: string): Promise<LabelDetail | null>;
    createLabel(input: { name: string }): Promise<LabelItem>;
    updateLabel(input: { labelId: string; name: string }): Promise<LabelItem>;
    deleteLabel(labelId: string): Promise<void>;
    attachLabel(input: { labelId: string; targetType: TargetType; targetId: string }): Promise<void>;
    detachLabel(input: { labelId: string; targetType: TargetType; targetId: string }): Promise<void>;
    listCollections(input?: { storyId?: string }): Promise<CollectionList>;
    collection(collectionId: string): Promise<CollectionDetail | null>;
    createCollection(input: { name: string; description?: string | null }): Promise<CollectionSummary>;
    updateCollection(input: { collectionId: string; name: string; description?: string | null }): Promise<CollectionSummary>;
    deleteCollection(collectionId: string): Promise<void>;
    addCollectionItem(input: { collectionId: string; storyId: string }): Promise<void>;
    removeCollectionItem(input: { collectionId: string; storyId: string }): Promise<void>;
    listFavorites(): Promise<FavoriteList>;
    setFavorite(input: { targetType: FavoriteTargetType; targetId: string }): Promise<void>;
    unsetFavorite(input: { targetType: FavoriteTargetType; targetId: string }): Promise<void>;
    listAnnotations(input: { targetType?: TargetType; targetId?: string }): Promise<AnnotationList>;
    createAnnotation(input: {
        targetType: TargetType;
        targetId: string;
        body: string;
        quote?: string | null;
        evidence?: string | null;
        actor?: string | null;
    }): Promise<Annotation>;
    updateAnnotation(input: {
        annotationId: string;
        body: string;
        quote?: string | null;
        evidence?: string | null;
        actor?: string | null;
    }): Promise<Annotation | null>;
    deleteAnnotation(annotationId: string): Promise<void>;
    listSavedViews(): Promise<SavedViewList>;
    createSavedView(input: { name: string; conditions: SavedViewConditionsInput }): Promise<SavedView>;
    updateSavedView(input: { savedViewId: string; name: string; conditions: SavedViewConditionsInput }): Promise<SavedView | null>;
    deleteSavedView(savedViewId: string): Promise<void>;
    listReadStates(input?: { storyIds?: readonly string[] }): Promise<ReadStateList>;
    markStoryRead(input: { storyId: string; revisionId?: string }): Promise<StoryReadStateSnapshot>;
    markStoryUnread(input: { storyId: string }): Promise<StoryReadStateSnapshot>;
    batchMarkStoriesRead(input: { storyIds: readonly string[] }): Promise<BatchMarkStoriesReadResult>;
}
