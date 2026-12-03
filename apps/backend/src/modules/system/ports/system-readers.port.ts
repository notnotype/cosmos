import type {
    Annotation,
    BoardDetail,
    BoardList,
    CollectionDetail,
    CollectionList,
    ExportedStoryReadState,
    FavoriteList,
    LabelDetail,
    LabelList,
    SavedViewList,
    SpotlightPlacementList,
    UserDataExportTarget,
} from "@cosmos/api-views";

export interface StorageStatsReaderPort {
    getCleanableAssetBytes(): Promise<number>;
}

export interface ExportTargetRef {
    targetType: string;
    targetId: string;
}

export interface UserDataExportReaderPort {
    listLabels(): Promise<LabelList>;
    getLabel(labelId: string): Promise<LabelDetail | null>;
    listCollections(): Promise<CollectionList>;
    getCollection(collectionId: string): Promise<CollectionDetail | null>;
    listFavorites(): Promise<FavoriteList>;
    listSavedViews(): Promise<SavedViewList>;
    listBoards(): Promise<BoardList>;
    getBoard(boardId: string): Promise<BoardDetail | null>;
    listAllAnnotations(): Promise<readonly Annotation[]>;
    listSpotlightPlacements(): Promise<SpotlightPlacementList>;
    listAllReadStates(): Promise<readonly ExportedStoryReadState[]>;
    resolveExportTargets(refs: readonly ExportTargetRef[]): Promise<UserDataExportTarget[]>;
}
