import type { PrismaClient } from "@prisma/client";
import type { FileBlobStore, SecretStorePort, StorageRoots, UnitOfWork } from "../shared/storage/index.js";
import type { CatalogPort } from "../modules/catalog/index.js";
import type { StoryDeepReadStore } from "../modules/story/index.js";
import { createBackendCore, type BackendCore, type BackendCoreOptions } from "./core.js";
import type { CosmosRepository } from "./repository-port.js";

/**
 * 仓储聚合门面：实现既有 `CosmosRepository` 与 `StoryDeepReadStore` 契约，
 * 内部全部委托给 `createBackendCore()` 装配出的 12 个模块适配器与 `UnitOfWork` 编排。
 * 阶段 3b-2 起 API HTTP 侧已完全迁移至各模块窄端口（`composition/http-ports.ts`），
 * 本类不再被 `AppModule` 或 HTTP 入口依赖，仅保留供 Worker 运行时与既有仓储集成测试使用。
 */
export class PrismaCosmosRepository implements CosmosRepository, StoryDeepReadStore {
    readonly core: BackendCore;
    readonly roots: StorageRoots;
    readonly prisma: PrismaClient;
    readonly blobs: FileBlobStore;
    readonly secrets: SecretStorePort;
    readonly uow: UnitOfWork;
    readonly catalog: CatalogPort;

    constructor(options: BackendCoreOptions | BackendCore = {}) {
        this.core = "storage" in options && "adapters" in options
            ? options
            : createBackendCore(options);
        this.roots = this.core.storage.roots;
        this.prisma = this.core.storage.prisma;
        this.blobs = this.core.storage.blobs;
        this.secrets = this.core.storage.secrets;
        this.uow = this.core.uow;
        this.catalog = this.core.catalog;
    }

    initialize() { return this.core.initialize(); }
    close() { return this.core.close(); }

    // sources
    createSource: CosmosRepository["createSource"] = (...a) => this.core.adapters.sources.createSource(...a);
    listSources: CosmosRepository["listSources"] = (...a) => this.core.adapters.sources.listSources(...a);
    getSource: CosmosRepository["getSource"] = (...a) => this.core.adapters.sources.getSource(...a);
    updateSource: CosmosRepository["updateSource"] = (...a) => this.core.adapters.sources.updateSource(...a);
    deleteSource: CosmosRepository["deleteSource"] = (...a) => this.core.adapters.sources.deleteSource(...a);
    listCollectionPlans: CosmosRepository["listCollectionPlans"] = (...a) => this.core.adapters.collectionPlans.listCollectionPlans(...a);
    getCollectionPlan: CosmosRepository["getCollectionPlan"] = (...a) => this.core.adapters.collectionPlans.getCollectionPlan(...a);
    updateCollectionPlan: CosmosRepository["updateCollectionPlan"] = (...a) => this.core.adapters.collectionPlans.updateCollectionPlan(...a);
    listScheduleTriggers: CosmosRepository["listScheduleTriggers"] = (...a) => this.core.adapters.collectionPlans.listScheduleTriggers(...a);
    rotateCollectionPlanWebhookEntry: CosmosRepository["rotateCollectionPlanWebhookEntry"] = (...a) => this.core.adapters.webhookEntries.rotateCollectionPlanWebhookEntry(...a);
    revokeCollectionPlanWebhookEntry: CosmosRepository["revokeCollectionPlanWebhookEntry"] = (...a) => this.core.adapters.webhookEntries.revokeCollectionPlanWebhookEntry(...a);
    resolveCollectionPlanWebhookEntry: CosmosRepository["resolveCollectionPlanWebhookEntry"] = (...a) => this.core.adapters.webhookEntries.resolveCollectionPlanWebhookEntry(...a);
    verifyCollectionPlanWebhookCredential: CosmosRepository["verifyCollectionPlanWebhookCredential"] = (...a) => this.core.adapters.webhookEntries.verifyCollectionPlanWebhookCredential(...a);
    createConnection: CosmosRepository["createConnection"] = (...a) => this.core.adapters.connections.createConnection(...a);
    listConnections: CosmosRepository["listConnections"] = (...a) => this.core.adapters.connections.listConnections(...a);
    getConnection: CosmosRepository["getConnection"] = (...a) => this.core.adapters.connections.getConnection(...a);
    updateConnection: CosmosRepository["updateConnection"] = (...a) => this.core.adapters.connections.updateConnection(...a);
    recordConnectionProbe: CosmosRepository["recordConnectionProbe"] = (...a) => this.core.adapters.connections.recordConnectionProbe(...a);
    deleteConnection: CosmosRepository["deleteConnection"] = (...a) => this.core.adapters.connections.deleteConnection(...a);
    getCheckpoint: CosmosRepository["getCheckpoint"] = (...a) => this.core.adapters.checkpoints.getCheckpoint(...a);
    getCheckpointSnapshot: CosmosRepository["getCheckpointSnapshot"] = (...a) => this.core.adapters.checkpoints.getCheckpointSnapshot(...a);
    setCheckpoint: CosmosRepository["setCheckpoint"] = (...a) => this.core.adapters.checkpoints.setCheckpoint(...a);
    setWorkflowIngestCheckpoint: CosmosRepository["setWorkflowIngestCheckpoint"] = (...a) => this.core.adapters.checkpoints.setWorkflowIngestCheckpoint(...a);
    listConnectorStateNamespaces: CosmosRepository["listConnectorStateNamespaces"] = (...a) => this.core.adapters.connectorStateExport.listConnectorStateNamespaces(...a);
    exportConnectorState: CosmosRepository["exportConnectorState"] = (...a) => this.core.adapters.connectorStateExport.exportConnectorState(...a);
    importConnectorState: CosmosRepository["importConnectorState"] = (...a) => this.core.adapters.connectorStateExport.importConnectorState(...a);

    // workflow
    createRun: CosmosRepository["createRun"] = (...a) => this.core.adapters.runs.createRun(...a);
    createQueuedRun: CosmosRepository["createQueuedRun"] = (...a) => this.core.adapters.runs.createQueuedRun(...a);
    createProbeJob: CosmosRepository["createProbeJob"] = (...a) => this.core.adapters.runs.createProbeJob(...a);
    createConfigProbeJob: CosmosRepository["createConfigProbeJob"] = (...a) => this.core.adapters.runs.createConfigProbeJob(...a);
    createConnectionProbeJob: CosmosRepository["createConnectionProbeJob"] = (...a) => this.core.adapters.runs.createConnectionProbeJob(...a);
    startRun: CosmosRepository["startRun"] = (...a) => this.core.adapters.runs.startRun(...a);
    completeRun: CosmosRepository["completeRun"] = (...a) => this.core.adapters.runs.completeRun(...a);
    getRun: CosmosRepository["getRun"] = (...a) => this.core.adapters.runs.getRun(...a);
    getJob: CosmosRepository["getJob"] = (...a) => this.core.adapters.runs.getJob(...a);
    listRunJobs: CosmosRepository["listRunJobs"] = (...a) => this.core.adapters.runs.listRunJobs(...a);
    listWorkflowAttempts: CosmosRepository["listWorkflowAttempts"] = (...a) => this.core.adapters.jobClaims.listWorkflowAttempts(...a);
    getWorkflowAttempt: CosmosRepository["getWorkflowAttempt"] = (...a) => this.core.adapters.jobClaims.getWorkflowAttempt(...a);
    claimNextJob: CosmosRepository["claimNextJob"] = (...a) => this.core.adapters.jobClaims.claimNextJob(...a);
    renewJobLease: CosmosRepository["renewJobLease"] = (...a) => this.core.adapters.jobClaims.renewJobLease(...a);
    completeJob: CosmosRepository["completeJob"] = (...a) => this.core.adapters.jobClaims.completeJob(...a);
    resetRunForRetry: CosmosRepository["resetRunForRetry"] = (...a) => this.core.adapters.jobClaims.resetRunForRetry(...a);
    touchWorkerHeartbeat: CosmosRepository["touchWorkerHeartbeat"] = (...a) => this.core.adapters.jobClaims.touchWorkerHeartbeat(...a);
    latestEventSequence: CosmosRepository["latestEventSequence"] = (...a) => this.core.adapters.eventsHealth.latestEventSequence(...a);
    events: CosmosRepository["events"] = (...a) => this.core.adapters.eventsHealth.events(...a);
    health: CosmosRepository["health"] = (...a) => this.core.adapters.eventsHealth.health(...a);

    // ingest orchestration + content
    persistIngestItem: CosmosRepository["persistIngestItem"] = (...a) => this.core.services.ingestOrchestrator.persistIngestItem(...a);
    persistWorkflowIngestItem: CosmosRepository["persistWorkflowIngestItem"] = (...a) => this.core.services.ingestOrchestrator.persistWorkflowIngestItem(...a);
    listContentUnchangedItems: CosmosRepository["listContentUnchangedItems"] = (...a) => this.core.adapters.contentMedia.listContentUnchangedItems(...a);
    listRetryableMediaAssets: CosmosRepository["listRetryableMediaAssets"] = (...a) => this.core.adapters.contentMedia.listRetryableMediaAssets(...a);
    applyMediaRetryOutcome: CosmosRepository["applyMediaRetryOutcome"] = (...a) => this.core.adapters.contentMedia.applyMediaRetryOutcome(...a);
    listRetentionCleanupCandidates: CosmosRepository["listRetentionCleanupCandidates"] = (...a) => this.core.adapters.contentMedia.listRetentionCleanupCandidates(...a);
    runMediaCleanup: CosmosRepository["runMediaCleanup"] = (...a) => this.core.adapters.contentMedia.runMediaCleanup(...a);
    getMediaCleanupReport: CosmosRepository["getMediaCleanupReport"] = (...a) => this.core.adapters.contentMedia.getMediaCleanupReport(...a);
    readAsset: CosmosRepository["readAsset"] = (...a) => this.core.adapters.contentMedia.readAsset(...a);
    feed: CosmosRepository["feed"] = (...a) => this.core.adapters.contentSearch.feed(...a);
    search: CosmosRepository["search"] = (...a) => this.core.adapters.contentSearch.search(...a);
    entries: CosmosRepository["entries"] = (...a) => this.core.adapters.contentSearch.entries(...a);
    entry: CosmosRepository["entry"] = (...a) => this.core.adapters.contentSearch.entry(...a);
    revision: CosmosRepository["revision"] = (...a) => this.core.adapters.contentSearch.revision(...a);
    linkEntryRelation: CosmosRepository["linkEntryRelation"] = (...a) => this.core.adapters.entryRelations.linkEntryRelation(...a);
    unlinkEntryRelation: CosmosRepository["unlinkEntryRelation"] = (...a) => this.core.adapters.entryRelations.unlinkEntryRelation(...a);

    // story
    story: CosmosRepository["story"] = (...a) => this.core.adapters.storyRead.story(...a);
    moveEntryToStory: CosmosRepository["moveEntryToStory"] = (...a) => this.core.adapters.stories.moveEntryToStory(...a);
    updateStoryRevision: CosmosRepository["updateStoryRevision"] = (...a) => this.core.adapters.stories.updateStoryRevision(...a);
    listStorySubtypes: CosmosRepository["listStorySubtypes"] = (...a) => this.core.adapters.stories.listStorySubtypes(...a);
    splitStory: CosmosRepository["splitStory"] = (...a) => this.core.adapters.stories.splitStory(...a);
    mergeStories: CosmosRepository["mergeStories"] = (...a) => this.core.adapters.storyMerge.mergeStories(...a);
    migrateStoryUserState: CosmosRepository["migrateStoryUserState"] = (...a) => this.core.adapters.storyUserStateMigration.migrateStoryUserState(...a);
    linkEntryStory: CosmosRepository["linkEntryStory"] = (...a) => this.core.adapters.entryStoryLinks.linkEntryStory(...a);
    unlinkEntryStory: CosmosRepository["unlinkEntryStory"] = (...a) => this.core.adapters.entryStoryLinks.unlinkEntryStory(...a);
    findStoryDeepReadRequest: StoryDeepReadStore["findStoryDeepReadRequest"] = (...a) => this.core.adapters.storyDeepRead.findStoryDeepReadRequest(...a);
    enqueueStoryDeepRead: StoryDeepReadStore["enqueueStoryDeepRead"] = (...a) => this.core.adapters.storyDeepRead.enqueueStoryDeepRead(...a);
    publishStoryDeepReadRevision: StoryDeepReadStore["publishStoryDeepReadRevision"] = (...a) => this.core.adapters.storyDeepRead.publishStoryDeepReadRevision(...a);
    getStoryDeepReadArtifact: StoryDeepReadStore["getStoryDeepReadArtifact"] = (...a) => this.core.adapters.storyDeepRead.getStoryDeepReadArtifact(...a);
    getStoryDeepReadRevision: StoryDeepReadStore["getStoryDeepReadRevision"] = (...a) => this.core.adapters.storyDeepRead.getStoryDeepReadRevision(...a);
    findStoryDeepReadRevisionByRun: StoryDeepReadStore["findStoryDeepReadRevisionByRun"] = (...a) => this.core.adapters.storyDeepRead.findStoryDeepReadRevisionByRun(...a);
    cancelStoryDeepReadGeneration: StoryDeepReadStore["cancelStoryDeepReadGeneration"] = (...a) => this.core.adapters.storyDeepRead.cancelStoryDeepReadGeneration(...a);
    listStoryDeepReadArtifacts: StoryDeepReadStore["listStoryDeepReadArtifacts"] = (...a) => this.core.adapters.storyDeepRead.listStoryDeepReadArtifacts(...a);

    // topics
    topic: CosmosRepository["topic"] = (...a) => this.core.adapters.topics.topic(...a);
    createTopic: CosmosRepository["createTopic"] = (...a) => this.core.adapters.topics.createTopic(...a);
    updateTopic: CosmosRepository["updateTopic"] = (...a) => this.core.adapters.topics.updateTopic(...a);
    mergeTopics: CosmosRepository["mergeTopics"] = (...a) => this.core.adapters.topics.mergeTopics(...a);
    listTopics: CosmosRepository["listTopics"] = (...a) => this.core.adapters.topics.listTopics(...a);
    addTopicMember: CosmosRepository["addTopicMember"] = (...a) => this.core.adapters.topicMemberships.addTopicMember(...a);
    updateTopicMemberRole: CosmosRepository["updateTopicMemberRole"] = (...a) => this.core.adapters.topicMemberships.updateTopicMemberRole(...a);
    removeTopicMember: CosmosRepository["removeTopicMember"] = (...a) => this.core.adapters.topicMemberships.removeTopicMember(...a);
    restoreTopicMember: CosmosRepository["restoreTopicMember"] = (...a) => this.core.adapters.topicMemberships.restoreTopicMember(...a);

    // entities
    entity: CosmosRepository["entity"] = (...a) => this.core.adapters.entities.entity(...a);
    createEntity: CosmosRepository["createEntity"] = (...a) => this.core.adapters.entities.createEntity(...a);
    updateEntity: CosmosRepository["updateEntity"] = (...a) => this.core.adapters.entities.updateEntity(...a);
    addEntityAlias: CosmosRepository["addEntityAlias"] = (...a) => this.core.adapters.entities.addEntityAlias(...a);
    removeEntityAlias: CosmosRepository["removeEntityAlias"] = (...a) => this.core.adapters.entities.removeEntityAlias(...a);
    listEntities: CosmosRepository["listEntities"] = (...a) => this.core.adapters.entities.listEntities(...a);
    linkStoryEntity: CosmosRepository["linkStoryEntity"] = (...a) => this.core.adapters.entityLinks.linkStoryEntity(...a);
    unlinkStoryEntity: CosmosRepository["unlinkStoryEntity"] = (...a) => this.core.adapters.entityLinks.unlinkStoryEntity(...a);
    createEntityRelation: CosmosRepository["createEntityRelation"] = (...a) => this.core.adapters.entityLinks.createEntityRelation(...a);
    removeEntityRelation: CosmosRepository["removeEntityRelation"] = (...a) => this.core.adapters.entityLinks.removeEntityRelation(...a);

    // organize
    label: CosmosRepository["label"] = (...a) => this.core.adapters.labels.label(...a);
    createLabel: CosmosRepository["createLabel"] = (...a) => this.core.adapters.labels.createLabel(...a);
    updateLabel: CosmosRepository["updateLabel"] = (...a) => this.core.adapters.labels.updateLabel(...a);
    listLabels: CosmosRepository["listLabels"] = (...a) => this.core.adapters.labels.listLabels(...a);
    deleteLabel: CosmosRepository["deleteLabel"] = (...a) => this.core.adapters.labels.deleteLabel(...a);
    attachLabel: CosmosRepository["attachLabel"] = (...a) => this.core.adapters.labels.attachLabel(...a);
    detachLabel: CosmosRepository["detachLabel"] = (...a) => this.core.adapters.labels.detachLabel(...a);
    collection: CosmosRepository["collection"] = (...a) => this.core.adapters.collections.collection(...a);
    createCollection: CosmosRepository["createCollection"] = (...a) => this.core.adapters.collections.createCollection(...a);
    updateCollection: CosmosRepository["updateCollection"] = (...a) => this.core.adapters.collections.updateCollection(...a);
    deleteCollection: CosmosRepository["deleteCollection"] = (...a) => this.core.adapters.collections.deleteCollection(...a);
    listCollections: CosmosRepository["listCollections"] = (...a) => this.core.adapters.collections.listCollections(...a);
    addCollectionItem: CosmosRepository["addCollectionItem"] = (...a) => this.core.adapters.collections.addCollectionItem(...a);
    removeCollectionItem: CosmosRepository["removeCollectionItem"] = (...a) => this.core.adapters.collections.removeCollectionItem(...a);
    setFavorite: CosmosRepository["setFavorite"] = (...a) => this.core.adapters.collections.setFavorite(...a);
    unsetFavorite: CosmosRepository["unsetFavorite"] = (...a) => this.core.adapters.collections.unsetFavorite(...a);
    listFavorites: CosmosRepository["listFavorites"] = (...a) => this.core.adapters.collections.listFavorites(...a);
    createAnnotation: CosmosRepository["createAnnotation"] = (...a) => this.core.adapters.annotations.createAnnotation(...a);
    updateAnnotation: CosmosRepository["updateAnnotation"] = (...a) => this.core.adapters.annotations.updateAnnotation(...a);
    deleteAnnotation: CosmosRepository["deleteAnnotation"] = (...a) => this.core.adapters.annotations.deleteAnnotation(...a);
    listAnnotations: CosmosRepository["listAnnotations"] = (...a) => this.core.adapters.annotations.listAnnotations(...a);
    createSavedView: CosmosRepository["createSavedView"] = (...a) => this.core.adapters.savedViews.createSavedView(...a);
    updateSavedView: CosmosRepository["updateSavedView"] = (...a) => this.core.adapters.savedViews.updateSavedView(...a);
    deleteSavedView: CosmosRepository["deleteSavedView"] = (...a) => this.core.adapters.savedViews.deleteSavedView(...a);
    listSavedViews: CosmosRepository["listSavedViews"] = (...a) => this.core.adapters.savedViews.listSavedViews(...a);
    listReadStates: CosmosRepository["listReadStates"] = (...a) => this.core.adapters.readStates.listReadStates(...a);
    markStoryRead: CosmosRepository["markStoryRead"] = (...a) => this.core.adapters.readStates.markStoryRead(...a);
    markStoryUnread: CosmosRepository["markStoryUnread"] = (...a) => this.core.adapters.readStates.markStoryUnread(...a);
    batchMarkStoriesRead: CosmosRepository["batchMarkStoriesRead"] = (...a) => this.core.adapters.readStates.batchMarkStoriesRead(...a);

    // board
    listBoards: CosmosRepository["listBoards"] = (...a) => this.core.adapters.boards.listBoards(...a);
    getBoard: CosmosRepository["getBoard"] = (...a) => this.core.adapters.boards.getBoard(...a);
    createBoard: CosmosRepository["createBoard"] = (...a) => this.core.adapters.boards.createBoard(...a);
    updateBoard: CosmosRepository["updateBoard"] = (...a) => this.core.adapters.boards.updateBoard(...a);
    deleteBoard: CosmosRepository["deleteBoard"] = (...a) => this.core.adapters.boards.deleteBoard(...a);
    ensureDefaultBoard: CosmosRepository["ensureDefaultBoard"] = (...a) => this.core.adapters.boards.ensureDefaultBoard(...a);
    createSection: CosmosRepository["createSection"] = (...a) => this.core.adapters.boardContent.createSection(...a);
    updateSection: CosmosRepository["updateSection"] = (...a) => this.core.adapters.boardContent.updateSection(...a);
    deleteSection: CosmosRepository["deleteSection"] = (...a) => this.core.adapters.boardContent.deleteSection(...a);
    createBlock: CosmosRepository["createBlock"] = (...a) => this.core.adapters.boardContent.createBlock(...a);
    updateBlockConfig: CosmosRepository["updateBlockConfig"] = (...a) => this.core.adapters.boardContent.updateBlockConfig(...a);
    setBlockVisibility: CosmosRepository["setBlockVisibility"] = (...a) => this.core.adapters.boardContent.setBlockVisibility(...a);
    duplicateBlock: CosmosRepository["duplicateBlock"] = (...a) => this.core.adapters.boardContent.duplicateBlock(...a);
    deleteBlock: CosmosRepository["deleteBlock"] = (...a) => this.core.adapters.boardContent.deleteBlock(...a);
    moveBlock: CosmosRepository["moveBlock"] = (...a) => this.core.adapters.boardContent.moveBlock(...a);
    listSpotlightPlacements: CosmosRepository["listSpotlightPlacements"] = (...a) => this.core.adapters.boardContent.listSpotlightPlacements(...a);
    createSpotlightPlacement: CosmosRepository["createSpotlightPlacement"] = (...a) => this.core.adapters.boardContent.createSpotlightPlacement(...a);
    deleteSpotlightPlacement: CosmosRepository["deleteSpotlightPlacement"] = (...a) => this.core.adapters.boardContent.deleteSpotlightPlacement(...a);

    // system
    getStorageStats: CosmosRepository["getStorageStats"] = (...a) => this.core.adapters.systemBackup.getStorageStats(...a);
    listBackups: CosmosRepository["listBackups"] = (...a) => this.core.adapters.systemBackup.listBackups(...a);
    createBackup: CosmosRepository["createBackup"] = (...a) => this.core.adapters.systemBackup.createBackup(...a);
    restoreBackup: CosmosRepository["restoreBackup"] = (...a) => this.core.adapters.systemBackup.restoreBackup(...a);
    exportUserData: CosmosRepository["exportUserData"] = (...a) => this.core.services.userDataExport.exportUserData(...a);
}
