import { randomUUID } from "node:crypto";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import { BackendStorageRuntime, type BackendStorageRuntimeOptions } from "../shared/storage/index.js";
import { createBuiltinManifestCatalog, type CatalogPort } from "../modules/catalog/index.js";
import {
    ConfiguredModels,
    ModelProviderCredentials,
    ModelProviderQuery,
    ModelProviderRemovals,
    PrismaConfiguredModelRepository,
    PrismaModelProviderQueryRepository,
    PrismaModelProviderRemovalRepository,
    PrismaProviderCredentialRepository,
    PrismaProviderDiscoveryReader,
    ProviderModelDiscoveryRunner,
    createHttpsProviderModelDirectory,
    withModelConfigurationLock,
} from "../modules/provider/index.js";
import {
    assertWorkflowActionFenceInTx,
    IngestWorkflowControlService,
    PrismaDomainEventWriter,
    PrismaEventsHealthAdapter,
    PrismaJobClaimsAdapter,
    PrismaRunsAdapter,
    PrismaWorkflowHostStore,
} from "../modules/workflow/index.js";
import {
    PrismaSystemBackupAdapter,
    PrismaSystemConfigRepository,
    SystemConfigService,
    UserDataExportService,
} from "../modules/system/index.js";
import {
    PrismaCheckpointAdapter,
    PrismaCollectionPlansAdapter,
    PrismaConnectionsAdapter,
    PrismaConnectorStateExportAdapter,
    PrismaConnectorStateStore,
    PrismaSourcesAdapter,
    PrismaWebhookEntriesAdapter,
} from "../modules/sources/index.js";
import { PrismaEntitiesAdapter, PrismaEntityLinksAdapter } from "../modules/entities/index.js";
import {
    PrismaAnnotationsAdapter,
    PrismaCollectionsAdapter,
    PrismaLabelsAdapter,
    PrismaReadStatesAdapter,
    PrismaSavedViewsAdapter,
    PrismaStoryOrganizationWriter,
} from "../modules/organize/index.js";
import {
    ContentCommands,
    ContentQuery,
    ContentRebuild,
    MediaCleanupWorkflowControlService,
    PrismaContentIngestAdapter,
    PrismaContentQueryRepository,
    PrismaContentRebuildRepository,
    PrismaContentSelectionRepository,
    PrismaEntryRelationsAdapter,
    PrismaMediaAdapter,
    PrismaSearchAdapter,
} from "../modules/content/index.js";
import { PrismaBoardContentAdapter, PrismaBoardsAdapter } from "../modules/board/index.js";
import { PrismaTopicMembershipsAdapter, PrismaTopicsAdapter } from "../modules/topics/index.js";
import {
    PostIngestKnowledgeService,
    PrismaEntryStoryLinksAdapter,
    PrismaStoriesAdapter,
    PrismaStoryAgentCandidateRepository,
    PrismaStoryAgentFailureCodeReader,
    PrismaStoryDeepReadAdapter,
    PrismaStoryMergeAdapter,
    PrismaStoryProjectionAdapter,
    PrismaStoryReadAdapter,
    PrismaStoryUserStateMigrationAdapter,
    StoryAgentCandidates,
    StoryAgentWorkflowControl,
    StoryDeepReadWorkflowControl,
} from "../modules/story/index.js";
import {
    PrismaWorkspaceSynthesisAdapter,
    PrismaWorkspacesAdapter,
    WorkspaceSynthesisWorkflowControl,
    createWorkspaceBindingTargetResolver,
    createWorkspaceStoryReader,
} from "../modules/workspaces/index.js";
import { IngestPersistenceOrchestrator } from "./ingest-orchestration.js";
import { createCompositionTargetReaders } from "./target-readers.js";

export interface BackendCoreOptions extends BackendStorageRuntimeOptions {
    catalog?: CatalogPort;
}

/**
 * 方案 A 共享组合根（Core）：
 * 只构造 logger、catalog、Prisma/UnitOfWork、各模块适配器与用例；
 * 禁止直接或间接 import `worker/`、`plugins/` 或 Nest HTTP。
 */
export function createBackendCore(options: BackendCoreOptions = {}) {
    const logger: LoggerPort | undefined = options.logger;
    const catalog: CatalogPort = options.catalog ?? createBuiltinManifestCatalog();
    const storage = new BackendStorageRuntime(options);
    const { prisma, uow, blobs, secrets, roots } = storage;

    // 1. Leaf modules: workflow & provider
    const domainEvents = new PrismaDomainEventWriter();
    const runs = new PrismaRunsAdapter(prisma, uow, domainEvents, logger);
    const jobClaims = new PrismaJobClaimsAdapter(prisma, uow, domainEvents, logger);
    const eventsHealth = new PrismaEventsHealthAdapter(prisma, logger);
    const workflowStore = new PrismaWorkflowHostStore(prisma, { logger });

    const providerQuery = new ModelProviderQuery(new PrismaModelProviderQueryRepository(prisma));
    const configuredModels = new ConfiguredModels(new PrismaConfiguredModelRepository(prisma));
    const providerRemovals = new ModelProviderRemovals({
        repository: new PrismaModelProviderRemovalRepository(prisma),
        secrets,
        onCleanupFailure: ({ secretRef, error }) => logger?.warn("model_provider.secret.delete_failed", {
            secretRef,
            message: error instanceof Error ? error.message : String(error),
        }),
    });
    const providerCredentials = new ModelProviderCredentials({
        repository: new PrismaProviderCredentialRepository(prisma),
        secrets,
        lock: (id, use) => withModelConfigurationLock(roots.dataRoot, id, use),
        operationId: randomUUID,
    });
    const providerDiscovery = new ProviderModelDiscoveryRunner({
        reader: new PrismaProviderDiscoveryReader(prisma),
        secrets,
        directory: createHttpsProviderModelDirectory(),
        ids: { nextId: (prefix) => `${prefix}-${randomUUID()}` },
        clock: { now: () => new Date() },
    });

    // 2. Read-only helpers for cycle-breaking target resolution
    const storyRead = new PrismaStoryReadAdapter(prisma);
    let resolveCanonicalTopicIdRef: (topicId: string) => Promise<string | null> = async () => null;
    const { boardTargetReader, organizeTargetReader, resolveExportTargets } = createCompositionTargetReaders({
        prisma,
        resolveCanonicalStoryId: (id) => storyRead.resolveCanonicalStoryId(id),
        resolveCanonicalTopicId: (id) => resolveCanonicalTopicIdRef(id),
    });

    // 3. sources
    const sources = new PrismaSourcesAdapter(prisma, uow, catalog, domainEvents);
    const collectionPlans = new PrismaCollectionPlansAdapter(prisma, uow);
    const connections = new PrismaConnectionsAdapter(prisma, uow, secrets, logger);
    const webhookEntries = new PrismaWebhookEntriesAdapter(prisma, secrets, collectionPlans, logger);
    const checkpoints = new PrismaCheckpointAdapter(prisma, uow, domainEvents, logger);
    const connectorStateStore = new PrismaConnectorStateStore(prisma);
    const connectorStateExport = new PrismaConnectorStateExportAdapter(prisma);

    // 4. entities
    const entities = new PrismaEntitiesAdapter(prisma);
    const entityLinks = new PrismaEntityLinksAdapter(prisma, domainEvents, entities, {
        resolveCanonicalStoryId: (id) => storyRead.resolveCanonicalStoryId(id),
        getStoryDetail: (id) => storyRead.story(id),
    });

    // 5. organize
    const labels = new PrismaLabelsAdapter(prisma, organizeTargetReader);
    const collections = new PrismaCollectionsAdapter(prisma, organizeTargetReader);
    const annotations = new PrismaAnnotationsAdapter(prisma, organizeTargetReader);
    const savedViews = new PrismaSavedViewsAdapter(prisma);
    const readStates = new PrismaReadStatesAdapter(prisma, organizeTargetReader);
    const storyOrganizationWriter = new PrismaStoryOrganizationWriter(prisma, domainEvents);

    // 6. content
    const contentIngest = new PrismaContentIngestAdapter(prisma);
    const contentMedia = new PrismaMediaAdapter(prisma, blobs, logger);
    const contentSearch = new PrismaSearchAdapter(prisma);
    const entryRelations = new PrismaEntryRelationsAdapter(prisma, (entryId) => contentSearch.entry(entryId));
    const contentRebuild = new ContentRebuild(new PrismaContentRebuildRepository(prisma, blobs));
    const contentQuery = new ContentQuery(new PrismaContentQueryRepository(prisma));
    const contentCommands = new ContentCommands(new PrismaContentSelectionRepository(prisma));

    // 7. board
    const boards = new PrismaBoardsAdapter(prisma);
    const boardContent = new PrismaBoardContentAdapter(prisma, domainEvents, boards, boardTargetReader);

    // 8. topics
    const topics = new PrismaTopicsAdapter(prisma, uow, domainEvents, boardContent, {
        resolveCanonicalStoryId: (id) => storyRead.resolveCanonicalStoryId(id),
    });
    resolveCanonicalTopicIdRef = (id) => topics.resolveCanonicalTopicId(id);
    const topicMemberships = new PrismaTopicMembershipsAdapter(prisma, domainEvents, topics, {
        resolveCanonicalStoryId: (id) => storyRead.resolveCanonicalStoryId(id),
    });

    // 9. story
    const storyProjection = new PrismaStoryProjectionAdapter(domainEvents);
    const stories = new PrismaStoriesAdapter(
        prisma,
        uow,
        domainEvents,
        contentIngest,
        entityLinks,
        topicMemberships,
        storyRead,
    );
    const storyMerge = new PrismaStoryMergeAdapter(
        uow,
        domainEvents,
        contentIngest,
        topicMemberships,
        entityLinks,
        storyOrganizationWriter,
        boardContent,
        storyRead,
    );
    const storyUserStateMigration = new PrismaStoryUserStateMigrationAdapter(
        prisma,
        uow,
        domainEvents,
        storyOrganizationWriter,
        boardContent,
        storyRead,
    );
    const entryStoryLinks = new PrismaEntryStoryLinksAdapter(
        prisma,
        (id) => storyRead.resolveCanonicalStoryId(id),
        (id) => storyRead.story(id),
    );
    const storyAgentCandidateRepo = new PrismaStoryAgentCandidateRepository(prisma);
    const storyAgentFailureCodes = new PrismaStoryAgentFailureCodeReader(prisma);
    const storyDeepRead = new PrismaStoryDeepReadAdapter(prisma, (id) => storyRead.resolveCanonicalStoryId(id));

    // 10. system (cycle-broken via composition-injected readers)
    const systemConfigRepo = new PrismaSystemConfigRepository(prisma);
    const systemConfig = new SystemConfigService(systemConfigRepo);
    const systemBackup = new PrismaSystemBackupAdapter(prisma, roots, contentMedia);
    const userDataExport = new UserDataExportService({
        listLabels: () => labels.listLabels(),
        getLabel: (id) => labels.label(id),
        listCollections: () => collections.listCollections(),
        getCollection: (id) => collections.collection(id),
        listFavorites: () => collections.listFavorites(),
        listSavedViews: () => savedViews.listSavedViews(),
        listBoards: () => boards.listBoards(),
        getBoard: (id) => boards.getBoard(id),
        listAllAnnotations: () => annotations.listAllAnnotations(),
        listSpotlightPlacements: () => boardContent.listSpotlightPlacements({}),
        listAllReadStates: () => readStates.listAllReadStatesForExport(),
        resolveExportTargets,
    });

    // 11. Cross-module ingest orchestrator (#46) & workflow controls
    const ingestOrchestrator = new IngestPersistenceOrchestrator(
        uow,
        blobs,
        contentIngest,
        storyProjection,
        runs,
        domainEvents,
        logger,
    );

    const ingestControl = new IngestWorkflowControlService({
        store: workflowStore,
        getSourceExecutionSnapshot: async (sourceId) => (await sources.getSource(sourceId)) ?? null,
        getCheckpointSnapshot: (planId) => checkpoints.getCheckpointSnapshot(planId),
    });
    const mediaCleanupControl = new MediaCleanupWorkflowControlService({
        store: workflowStore,
    });
    const storyAgentCandidates = new StoryAgentCandidates(storyAgentCandidateRepo);
    const storyAgentControl = new StoryAgentWorkflowControl({
        store: workflowStore,
        content: contentQuery,
        systemConfig: systemConfigRepo,
        failureCodes: storyAgentFailureCodes,
        candidates: storyAgentCandidateRepo,
        stories: {
            readStory: async (storyId) => {
                const detail = await storyRead.story(storyId);
                if (!detail) return null;
                const allEntries = [...detail.entries, ...(detail.entry ? [detail.entry] : [])];
                return {
                    storyId: detail.story.id,
                    storyRevisionId: detail.story.revisionId,
                    title: detail.story.title,
                    summary: detail.story.summary ?? "",
                    entryRevisionIds: [...new Set(allEntries.flatMap((entry) => entry.revisions.map((rev) => rev.id)))],
                };
            },
        },
    });
    const postIngestKnowledge = new PostIngestKnowledgeService({
        storyAgentControl,
        systemConfig: systemConfigRepo,
        stories: storyRead,
        content: contentQuery,
        candidates: storyAgentCandidateRepo,
        recordSkipEvent: async (event) => {
            await uow.run((tx) => domainEvents.append(tx, {
                type: "knowledge.auto_enqueue_skipped.v1",
                aggregateType: "CollectionPlan",
                aggregateId: event.planId,
                workflowRunId: event.ingestWorkflowRunId,
                idempotencyKey: `knowledge-auto-skip:${event.ingestWorkflowRunId}`,
                payload: {
                    planId: event.planId,
                    sourceId: event.sourceId,
                    candidateStoryCount: event.candidateStoryCount,
                    reason: event.reason,
                },
            }));
        },
        assertFence: async (fence) => {
            await uow.run((tx) => assertWorkflowActionFenceInTx(tx, fence, fence.workflowRunId));
        },
        logger,
    });
    const storyDeepReadControl = new StoryDeepReadWorkflowControl({
        store: storyDeepRead,
        workflows: workflowStore,
        content: contentQuery,
        systemConfig: systemConfigRepo,
        failureCodes: storyAgentFailureCodes,
        stories: {
            readStory: async (storyId) => {
                const detail = await storyRead.story(storyId);
                if (!detail) return null;
                return {
                    storyId: detail.story.id,
                    storyRevisionId: detail.story.revisionId,
                    sources: detail.entries.flatMap((entry) =>
                        entry.currentRevisionId ? [{ entryId: entry.id, entryRevisionId: entry.currentRevisionId }] : [],
                    ),
                };
            },
        },
    });
    const workspaceBindingResolver = createWorkspaceBindingTargetResolver({
        prisma,
        storyRead,
        topics,
        contentSearch,
    });
    const workspaceStoryReader = createWorkspaceStoryReader(storyRead);
    const workspaces = new PrismaWorkspacesAdapter(prisma, workspaceBindingResolver);
    const workspaceSynthesis = new PrismaWorkspaceSynthesisAdapter(prisma);
    const workspaceSynthesisControl = new WorkspaceSynthesisWorkflowControl({
        store: workspaceSynthesis,
        workspaces,
        workflows: workflowStore,
        targetResolver: workspaceBindingResolver,
        stories: workspaceStoryReader,
        content: contentQuery,
        systemConfig: systemConfigRepo,
        failureCodes: storyAgentFailureCodes,
    });

    return {
        logger,
        catalog,
        storage,
        uow,
        workflowStore,
        adapters: {
            domainEvents,
            runs,
            jobClaims,
            eventsHealth,
            sources,
            collectionPlans,
            connections,
            webhookEntries,
            checkpoints,
            connectorStateStore,
            connectorStateExport,
            entities,
            entityLinks,
            labels,
            collections,
            annotations,
            savedViews,
            readStates,
            storyOrganizationWriter,
            contentIngest,
            contentMedia,
            contentSearch,
            entryRelations,
            boards,
            boardContent,
            topics,
            topicMemberships,
            storyRead,
            storyProjection,
            stories,
            storyMerge,
            storyUserStateMigration,
            entryStoryLinks,
            storyAgentCandidateRepo,
            storyAgentFailureCodes,
            storyDeepRead,
            workspaces,
            workspaceSynthesis,
            systemConfigRepo,
            systemBackup,
        },
        services: {
            providerQuery,
            configuredModels,
            providerRemovals,
            providerCredentials,
            providerDiscovery,
            systemConfig,
            userDataExport,
            contentRebuild,
            contentQuery,
            contentCommands,
            ingestOrchestrator,
            ingestControl,
            mediaCleanupControl,
            storyAgentCandidates,
            storyAgentControl,
            postIngestKnowledge,
            storyDeepReadControl,
            workspaceSynthesisControl,
        },
        initialize: () => storage.initialize(),
        close: () => storage.close(),
    };
}

export type BackendCore = ReturnType<typeof createBackendCore>;
