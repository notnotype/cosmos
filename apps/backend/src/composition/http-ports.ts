import type { BoardHttpPort } from "../modules/board/index.js";
import type { ContentHttpPort } from "../modules/content/index.js";
import type { EntitiesHttpPort } from "../modules/entities/index.js";
import type { OrganizeHttpPort } from "../modules/organize/index.js";
import type {
    ConnectionsHttpPort,
    SourcesHttpPort,
    WebhookHookRepositoryPort,
} from "../modules/sources/index.js";
import type { StoryHttpPort } from "../modules/story/index.js";
import type { SystemOperationsPort } from "../modules/system/index.js";
import type { TopicsHttpPort } from "../modules/topics/index.js";
import { createWorkspacesHttpPort, type WorkspacesHttpPort } from "../modules/workspaces/index.js";
import { createHealthSnapshot, type WorkflowRunsHttpPort } from "../modules/workflow/index.js";
import type { BackendCore } from "./core.js";

export interface BackendHttpPorts {
    systemOperations: SystemOperationsPort;
    workflowRuns: WorkflowRunsHttpPort;
    sources: SourcesHttpPort;
    connections: ConnectionsHttpPort;
    webhook: WebhookHookRepositoryPort;
    entities: EntitiesHttpPort;
    organize: OrganizeHttpPort;
    content: ContentHttpPort;
    board: BoardHttpPort;
    topics: TopicsHttpPort;
    story: StoryHttpPort;
    workspaces: WorkspacesHttpPort;
}

/**
 * 将 `BackendCore` 内的 12 个模块适配器与服务投影为各业务模块 Controller 的窄 HTTP 端口，
 * 避免 HTTP 层依赖大一统仓储门面。
 */
export function createBackendHttpPorts(core: BackendCore): BackendHttpPorts {
    const { adapters, services } = core;

    const systemOperations: SystemOperationsPort = {
        health: async () => {
            const state = await adapters.eventsHealth.health();
            return createHealthSnapshot({
                version: process.env.COSMOS_VERSION ?? "0.1.0",
                ...state,
            });
        },
        getStorageStats: () => adapters.systemBackup.getStorageStats(),
        listBackups: () => adapters.systemBackup.listBackups(),
        createBackup: () => adapters.systemBackup.createBackup(),
        restoreBackup: (backupId) => adapters.systemBackup.restoreBackup(backupId),
        exportUserData: () => services.userDataExport.exportUserData(),
    };

    const workflowRuns: WorkflowRunsHttpPort = {
        getRun: (runId) => adapters.runs.getRun(runId),
        listRunJobs: (runId) => adapters.runs.listRunJobs(runId),
        getJob: (jobId) => adapters.runs.getJob(jobId),
        listWorkflowAttempts: (jobId) => adapters.jobClaims.listWorkflowAttempts(jobId),
        getWorkflowAttempt: (attemptId) => adapters.jobClaims.getWorkflowAttempt(attemptId),
        events: (input) => adapters.eventsHealth.events(input),
        latestEventSequence: () => adapters.eventsHealth.latestEventSequence(),
    };

    const sources: SourcesHttpPort = {
        listSources: () => adapters.sources.listSources(),
        getSource: (sourceId) => adapters.sources.getSource(sourceId),
        createSource: (input) => adapters.sources.createSource(input),
        updateSource: (sourceId, input) => adapters.sources.updateSource(sourceId, input),
        deleteSource: (input) => adapters.sources.deleteSource(input),
        getConnection: (connectionId) => adapters.connections.getConnection(connectionId),
        createProbeJob: (input) => adapters.runs.createProbeJob(input),
        createConfigProbeJob: (input) => adapters.runs.createConfigProbeJob(input),
        getJob: (jobId) => adapters.runs.getJob(jobId),
        createQueuedRun: (input) => adapters.runs.createQueuedRun(input),
        listCollectionPlans: () => adapters.collectionPlans.listCollectionPlans(),
        getCollectionPlan: (planId) => adapters.collectionPlans.getCollectionPlan(planId),
        updateCollectionPlan: (planId, input) => adapters.collectionPlans.updateCollectionPlan(planId, input),
        rotateCollectionPlanWebhookEntry: (planId) => adapters.webhookEntries.rotateCollectionPlanWebhookEntry(planId),
        revokeCollectionPlanWebhookEntry: (planId) => adapters.webhookEntries.revokeCollectionPlanWebhookEntry(planId),
    };

    const connections: ConnectionsHttpPort = {
        listConnections: () => adapters.connections.listConnections(),
        getConnection: (connectionId) => adapters.connections.getConnection(connectionId),
        createConnection: (input) => adapters.connections.createConnection(input),
        updateConnection: (connectionId, input) => adapters.connections.updateConnection(connectionId, input),
        deleteConnection: (connectionId) => adapters.connections.deleteConnection(connectionId),
        createConnectionProbeJob: (input) => adapters.runs.createConnectionProbeJob(input),
        getJob: (jobId) => adapters.runs.getJob(jobId),
        listConnectorStateNamespaces: () => adapters.connectorStateExport.listConnectorStateNamespaces(),
        exportConnectorState: (scope) => adapters.connectorStateExport.exportConnectorState(scope),
        importConnectorState: (command) => adapters.connectorStateExport.importConnectorState(command),
    };

    const webhook: WebhookHookRepositoryPort = {
        resolveCollectionPlanWebhookEntry: (token) => adapters.webhookEntries.resolveCollectionPlanWebhookEntry(token),
        verifyCollectionPlanWebhookCredential: (secretRef, credential) =>
            adapters.webhookEntries.verifyCollectionPlanWebhookCredential(secretRef, credential),
    };

    const entities: EntitiesHttpPort = {
        listEntities: (input) => adapters.entities.listEntities(input),
        entity: (entityId) => adapters.entities.entity(entityId),
        createEntity: (input) => adapters.entities.createEntity(input),
        updateEntity: (input) => adapters.entities.updateEntity(input),
        addEntityAlias: (input) => adapters.entities.addEntityAlias(input),
        removeEntityAlias: (input) => adapters.entities.removeEntityAlias(input),
        linkStoryEntity: (input) => adapters.entityLinks.linkStoryEntity(input),
        unlinkStoryEntity: (input) => adapters.entityLinks.unlinkStoryEntity(input),
        createEntityRelation: (input) => adapters.entityLinks.createEntityRelation(input),
        removeEntityRelation: (input) => adapters.entityLinks.removeEntityRelation(input),
    };

    const organize: OrganizeHttpPort = {
        listLabels: () => adapters.labels.listLabels(),
        label: (labelId) => adapters.labels.label(labelId),
        createLabel: (input) => adapters.labels.createLabel(input),
        updateLabel: (input) => adapters.labels.updateLabel(input),
        deleteLabel: (labelId) => adapters.labels.deleteLabel(labelId),
        attachLabel: (input) => adapters.labels.attachLabel(input),
        detachLabel: (input) => adapters.labels.detachLabel(input),
        listCollections: (input) => adapters.collections.listCollections(input),
        collection: (collectionId) => adapters.collections.collection(collectionId),
        createCollection: (input) => adapters.collections.createCollection(input),
        updateCollection: (input) => adapters.collections.updateCollection(input),
        deleteCollection: (collectionId) => adapters.collections.deleteCollection(collectionId),
        addCollectionItem: (input) => adapters.collections.addCollectionItem(input),
        removeCollectionItem: (input) => adapters.collections.removeCollectionItem(input),
        listFavorites: () => adapters.collections.listFavorites(),
        setFavorite: (input) => adapters.collections.setFavorite(input),
        unsetFavorite: (input) => adapters.collections.unsetFavorite(input),
        listAnnotations: (input) => adapters.annotations.listAnnotations(input),
        createAnnotation: (input) => adapters.annotations.createAnnotation(input),
        updateAnnotation: (input) => adapters.annotations.updateAnnotation(input),
        deleteAnnotation: (annotationId) => adapters.annotations.deleteAnnotation(annotationId),
        listSavedViews: () => adapters.savedViews.listSavedViews(),
        createSavedView: (input) => adapters.savedViews.createSavedView(input),
        updateSavedView: (input) => adapters.savedViews.updateSavedView(input),
        deleteSavedView: (savedViewId) => adapters.savedViews.deleteSavedView(savedViewId),
        listReadStates: (input) => adapters.readStates.listReadStates(input),
        markStoryRead: (input) => adapters.readStates.markStoryRead(input),
        markStoryUnread: (input) => adapters.readStates.markStoryUnread(input),
        batchMarkStoriesRead: (input) => adapters.readStates.batchMarkStoriesRead(input),
    };

    const content: ContentHttpPort = {
        feed: (input) => adapters.contentSearch.feed(input),
        search: (input) => adapters.contentSearch.search(input),
        entries: (input) => adapters.contentSearch.entries(input),
        entry: (entryId) => adapters.contentSearch.entry(entryId),
        revision: (revisionId) => adapters.contentSearch.revision(revisionId),
        readAsset: (assetId) => adapters.contentMedia.readAsset(assetId),
        linkEntryRelation: (input) => adapters.entryRelations.linkEntryRelation(input),
        unlinkEntryRelation: (input) => adapters.entryRelations.unlinkEntryRelation(input),
        getMediaCleanupReport: (runId) => adapters.contentMedia.getMediaCleanupReport(runId),
    };

    const board: BoardHttpPort = {
        listBoards: () => adapters.boards.listBoards(),
        getBoard: (boardId) => adapters.boards.getBoard(boardId),
        createBoard: (input) => adapters.boards.createBoard(input),
        updateBoard: (input) => adapters.boards.updateBoard(input),
        deleteBoard: (boardId) => adapters.boards.deleteBoard(boardId),
        ensureDefaultBoard: () => adapters.boards.ensureDefaultBoard(),
        createSection: (input) => adapters.boardContent.createSection(input),
        updateSection: (input) => adapters.boardContent.updateSection(input),
        deleteSection: (sectionId) => adapters.boardContent.deleteSection(sectionId),
        createBlock: (input) => adapters.boardContent.createBlock(input),
        updateBlockConfig: (input) => adapters.boardContent.updateBlockConfig(input),
        moveBlock: (input) => adapters.boardContent.moveBlock(input),
        setBlockVisibility: (input) => adapters.boardContent.setBlockVisibility(input),
        duplicateBlock: (blockId) => adapters.boardContent.duplicateBlock(blockId),
        deleteBlock: (blockId) => adapters.boardContent.deleteBlock(blockId),
        listSpotlightPlacements: (query) => adapters.boardContent.listSpotlightPlacements(query),
        createSpotlightPlacement: (input) => adapters.boardContent.createSpotlightPlacement(input),
        deleteSpotlightPlacement: (placementId) => adapters.boardContent.deleteSpotlightPlacement(placementId),
    };

    const topics: TopicsHttpPort = {
        listTopics: (input) => adapters.topics.listTopics(input),
        topic: (topicId) => adapters.topics.topic(topicId),
        createTopic: (input) => adapters.topics.createTopic(input),
        updateTopic: (input) => adapters.topics.updateTopic(input),
        mergeTopics: (input) => adapters.topics.mergeTopics(input),
        addTopicMember: (input) => adapters.topicMemberships.addTopicMember(input),
        updateTopicMemberRole: (input) => adapters.topicMemberships.updateTopicMemberRole(input),
        removeTopicMember: (input) => adapters.topicMemberships.removeTopicMember(input),
        restoreTopicMember: (input) => adapters.topicMemberships.restoreTopicMember(input),
    };

    const story: StoryHttpPort = {
        story: (storyId) => adapters.storyRead.story(storyId),
        listStorySubtypes: (input) => adapters.stories.listStorySubtypes(input),
        moveEntryToStory: (input) => adapters.stories.moveEntryToStory(input),
        updateStoryRevision: (input) => adapters.stories.updateStoryRevision(input),
        mergeStories: (input) => adapters.storyMerge.mergeStories(input),
        splitStory: (input) => adapters.stories.splitStory(input),
        migrateStoryUserState: (input) => adapters.storyUserStateMigration.migrateStoryUserState(input),
        linkEntryStory: (input) => adapters.entryStoryLinks.linkEntryStory(input),
        unlinkEntryStory: (input) => adapters.entryStoryLinks.unlinkEntryStory(input),
    };

    const workspaces = createWorkspacesHttpPort(
        adapters.workspaces,
        services.workspaceSynthesisControl,
    );

    return {
        systemOperations,
        workflowRuns,
        sources,
        connections,
        webhook,
        entities,
        organize,
        content,
        board,
        topics,
        story,
        workspaces,
    };
}
