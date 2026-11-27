import {
    annotationTargetQuerySchema,
    collectionItemCommandSchema,
    createAnnotationCommandSchema,
    createCollectionCommandSchema,
    createLabelCommandSchema,
    createSavedViewCommandSchema,
    favoriteCommandSchema,
    labelAssignmentCommandSchema,
    updateAnnotationCommandSchema,
    updateCollectionCommandSchema,
    updateLabelCommandSchema,
    updateSavedViewCommandSchema,
    type AnnotationTargetQuery,
    type CollectionItemCommand,
    type CreateAnnotationCommand,
    type CreateCollectionCommand,
    type CreateLabelCommand,
    type CreateSavedViewCommand,
    type FavoriteCommand,
    type LabelAssignmentCommand,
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

export type {
    AnnotationTargetQuery,
    CollectionItemCommand,
    CreateAnnotationCommand,
    CreateCollectionCommand,
    CreateLabelCommand,
    CreateSavedViewCommand,
    FavoriteCommand,
    LabelAssignmentCommand,
    UpdateAnnotationCommand,
    UpdateCollectionCommand,
    UpdateLabelCommand,
    UpdateSavedViewCommand,
};
