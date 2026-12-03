import {
    annotationTargetQuerySchema,
    batchMarkStoriesReadCommandSchema,
    collectionItemCommandSchema,
    createAnnotationCommandSchema,
    createCollectionCommandSchema,
    createLabelCommandSchema,
    createSavedViewCommandSchema,
    favoriteCommandSchema,
    labelAssignmentCommandSchema,
    markStoryReadCommandSchema,
    markStoryUnreadCommandSchema,
    readStateListQuerySchema,
    updateAnnotationCommandSchema,
    updateCollectionCommandSchema,
    updateLabelCommandSchema,
    updateSavedViewCommandSchema,
    type AnnotationTargetQuery,
    type BatchMarkStoriesReadCommand,
    type CollectionItemCommand,
    type CreateAnnotationCommand,
    type CreateCollectionCommand,
    type CreateLabelCommand,
    type CreateSavedViewCommand,
    type FavoriteCommand,
    type LabelAssignmentCommand,
    type MarkStoryReadCommand,
    type MarkStoryUnreadCommand,
    type ReadStateListQuery,
    type UpdateAnnotationCommand,
    type UpdateCollectionCommand,
    type UpdateLabelCommand,
    type UpdateSavedViewCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const createLabelPipe = new SchemaPipe<CreateLabelCommand>(createLabelCommandSchema);
export const updateLabelPipe = new SchemaPipe<UpdateLabelCommand>(updateLabelCommandSchema);
export const labelAssignmentPipe = new SchemaPipe<LabelAssignmentCommand>(labelAssignmentCommandSchema);
export const createCollectionPipe = new SchemaPipe<CreateCollectionCommand>(createCollectionCommandSchema);
export const updateCollectionPipe = new SchemaPipe<UpdateCollectionCommand>(updateCollectionCommandSchema);
export const collectionItemPipe = new SchemaPipe<CollectionItemCommand>(collectionItemCommandSchema);
export const favoritePipe = new SchemaPipe<FavoriteCommand>(favoriteCommandSchema);
export const annotationTargetQueryPipe = new SchemaPipe<AnnotationTargetQuery>(annotationTargetQuerySchema);
export const createAnnotationPipe = new SchemaPipe<CreateAnnotationCommand>(createAnnotationCommandSchema);
export const updateAnnotationPipe = new SchemaPipe<UpdateAnnotationCommand>(updateAnnotationCommandSchema);
export const createSavedViewPipe = new SchemaPipe<CreateSavedViewCommand>(createSavedViewCommandSchema);
export const updateSavedViewPipe = new SchemaPipe<UpdateSavedViewCommand>(updateSavedViewCommandSchema);
export const readStateListQueryPipe = new SchemaPipe<ReadStateListQuery>(readStateListQuerySchema);
export const markStoryReadPipe = new SchemaPipe<MarkStoryReadCommand>(markStoryReadCommandSchema);
export const markStoryUnreadPipe = new SchemaPipe<MarkStoryUnreadCommand>(markStoryUnreadCommandSchema);
export const batchMarkStoriesReadPipe = new SchemaPipe<BatchMarkStoriesReadCommand>(batchMarkStoriesReadCommandSchema);

export type {
    AnnotationTargetQuery,
    BatchMarkStoriesReadCommand,
    CollectionItemCommand,
    CreateAnnotationCommand,
    CreateCollectionCommand,
    CreateLabelCommand,
    CreateSavedViewCommand,
    FavoriteCommand,
    LabelAssignmentCommand,
    MarkStoryReadCommand,
    MarkStoryUnreadCommand,
    ReadStateListQuery,
    UpdateAnnotationCommand,
    UpdateCollectionCommand,
    UpdateLabelCommand,
    UpdateSavedViewCommand,
};
