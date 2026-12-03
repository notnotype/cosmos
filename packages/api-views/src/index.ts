/**
 * 包入口：只做导出与模块地图，不放实现。
 * 公共面由 `entry-surface.txt` 冻结、`entry-contract.test.ts` 看守；改导出前先看 `MODULE.md`。
 */

export {
    deepReadLimits, deepReadGenerationRequestSchema, deepReadGenerationSchema, deepReadErrorCodeSchema,
    artifactReadSchema, artifactSnapshotSchema, deepReadArtifactListItemSchema, deepReadArtifactListSchema,
    revisionSummarySchema,
    revisionDetailSchema as storyDeepReadRevisionDetailSchema,
    reportSectionSchema, reportBlockSchema, reportInlineInputSchema, reportBlockInputSchema,
    reportSectionInputSchema, reportInputSchema, normalizeReportInput,
    inputProjectionSchema, sourceStatusSchema, deepReadRequestHashInputSchema,
    type DeepReadGenerationRequest, type DeepReadGeneration, type DeepReadErrorCode,
    type ArtifactRead, type ArtifactSnapshot, type DeepReadArtifactListItem, type DeepReadArtifactList,
    type RevisionSummary,
    type RevisionDetail as StoryDeepReadRevisionDetail,
    type ReportSection, type ReportBlock, type ReportInlineInput, type ReportBlockInput,
    type ReportSectionInput, type ReportInput, type NormalizeReportResult,
    type InputProjection, type SourceStatus, type DeepReadRequestHashInput,
} from "./story-deep-read.js";

export {
    systemConfigDtoSchema, updateSystemConfigCommandSchema,
    type SystemConfigDto, type UpdateSystemConfigCommand,
} from "./system-config.js";

export {
    aiHotSourceConfigSchema, assetErrorCodeSchema, assetErrorCodes, bilibiliSearchSourceConfigSchema,
    bilibiliSourceConfigSchema,
    connectionInstanceSchema, connectionStatusSchema, contentKindSchema, contentMetricsSchema,
    createConnectionCommandSchema, createSourceCommandSchema, deleteSourceCommandSchema,
    discoveryChannelSchema,
    fixtureRssSourceConfigSchema,
    getSourceConfigurationSchema, idempotencyKeySchema, ingestCommandSchema,
    knowledgePolicyLimits, knowledgePolicyTaskSchema,
    mediaPolicyCeilings, mediaPolicyImagesSchema, mediaRetryCeiling, mediaRetryPolicySchema,
    MODEL_CONNECTION_CONNECTOR_ID,
    openCliProfileSchema,
    protocolVersion, publisherKindSchema, publisherMetricsSchema, publisherSchema,
    retryableAssetErrorCodes, rssSourceConfigSchema,
    sourceConfigSchema, sourceConfigurationSchemas, sourceConnectorIdSchema,
    sourceDefinitionRefSchema, sourceExecutionSnapshotSchema, sourceKindSchema,
    sourceKnowledgePolicySchema,
    sourceMediaPolicySchema, sourceOperationIdSchema, sourceProbeResultSchema,
    sourceRevisionIdSchema, sourceSnapshotSchema, sourceTestResultSchema,
    temporalFallbackSchema, temporalPrecisionSchema, temporalValueSchema, triggerBindingSchema,
    triggerConfigSchema, triggerIntervalSchema, triggerKindSchema,
    updateConnectionCommandSchema, updateSourceCommandSchema, type AiHotSourceConfig,
    type AssetErrorCode, type BilibiliSourceConfig, type ConnectionInstance,
    type ConnectionStatus, type ContentKind, type ContentMetrics, type CreateConnectionCommand,
    type CreateSourceCommand, type DeleteSourceCommand, type DiscoveryChannel, type FixtureRssSourceConfig, type IngestCommand,
    type KnowledgePolicyTask,
    type MediaPolicyImages, type MediaRetryPolicy, type Publisher, type PublisherKind,
    type PublisherMetrics, type RssSourceConfig,
    type SourceConfig, type SourceConnectionProjection, type SourceConnectorId, type SourceDefinitionRef,
    type SourceExecutionSnapshot, type SourceKind, type SourceMediaPolicy,
    type SourceKnowledgePolicy,
    type SourceOperationId, type SourceProbeResult, type SourceRevisionId, type SourceSnapshot,
    type SourceTestResult, type TemporalFallback, type TemporalPrecision, type TemporalValue,
    type TriggerBinding, type TriggerConfig, type TriggerKind, type UpdateConnectionCommand,
    type UpdateSourceCommand,
} from "./base.js";

export {
    contentInputBudget, contentInlineSchema, contentBlockSchema, structuredSourceBlockSchema,
    contentSourceSchema, evidenceRefSchema, evidenceStatusSchema, contentEvidenceSchema,
    contentRepresentationSchema, structuredContentViewSchema, type StructuredContentViewContract, contentProfileSchema,
    contentSelectionCommandSchema, contentSelectionResultSchema, contentRebuildCommandSchema, contentRebuildResultSchema,
    type ContentSourceContract, type ContentBlockContract, type StructuredSourceBlockContract,
    type EvidenceRefContract, type ContentRepresentationContract, type ContentEvidenceContract,
    type ContentProfileContract,
} from "./content-representation.js";

export {
    collectionPlanOverlapPolicySchema, collectionPlanSnapshotSchema,
    collectionPlanWebhookEntryPath, collectionPlanWebhookEntrySchema,
    createCollectionPlanCommandSchema, updateCollectionPlanCommandSchema,
    type CollectionPlanOverlapPolicy, type CollectionPlanSnapshot,
    type CollectionPlanWebhookEntry,
    type CreateCollectionPlanCommand, type UpdateCollectionPlanCommand,
} from "./collection-plan.js";

export {
    assetSnapshotSchema, assetStatusSchema, connectionProbeJobPayloadSchema,
    connectionProbeJobSnapshotSchema, connectionProbeOutcomeSchema, connectionProbeResultSchema,
    connectorDescriptorSchema, ingestResultSchema,
    jobKindSchema, jobListSchema, jobSnapshotSchema, jobStatusSchema, jsonSchemaRefSchema, manifestHashSchema,
    mediaCleanupCommandSchema, mediaCleanupEntrySchema, mediaCleanupReportSchema,
    mediaCleanupRunSnapshotSchema, publicAssetSnapshotSchema, sourceAuthSchema,
    sourceConfigProbeCommandSchema,
    sourceConfigProbeJobPayloadSchema, sourceConfigProbeJobSnapshotSchema,
    sourceConfigProbeResultSchema, sourceDefinitionManifestSchema, sourceDefinitionPageSchema,
    sourceDefinitionStatusSchema, sourceOperationManifestSchema, stepStatusSchema,
    type AssetSnapshot, type AssetStatus, type ConnectionProbeJobPayload,
    type ConnectionProbeJobSnapshot, type ConnectionProbeOutcome, type ConnectionProbeResult,
    type ConnectorDescriptor, type IngestResult,
    type JobKind, type JobSnapshot, type JobStatus, type JsonSchemaRef, type ManifestHash,
    type MediaCleanupCommand, type MediaCleanupEntry, type MediaCleanupReport,
    type MediaCleanupRunSnapshot, type PublicAssetSnapshot, type SourceAuth,
    type SourceConfigProbeCommand,
    type SourceConfigProbeJobSnapshot, type SourceConfigProbeResult,
    type SourceDefinitionManifest, type SourceDefinitionPage, type SourceDefinitionStatus,
    type SourceOperationManifest, type StepStatus,
} from "./source.js";
export {
    cancelRunCommandSchema, recoverRunCommandSchema, rerunRunCommandSchema,
    runControlActionSchema, runControlResultSchema, runSnapshotSchema, runStatusSchema,
    type CancelRunCommand, type RecoverRunCommand, type RerunRunCommand, type RunControlAction,
    type RunControlResult, type RunSnapshot, type RunStatus,
} from "./run-control.js";
export {
    backupSnapshotSchema, connectorStateExportQuerySchema, connectorStateExportSchema,
    connectorStateImportCommandSchema,
    connectorStateImportResultSchema, connectorStateNamespaceSummarySchema,
    eventSnapshotSchema, healthResponseSchema, serviceErrorCodeSchema,
    serviceErrorSchema, snapshotRequiredPayloadSchema, sseEventSchema, storageStatsSchema,
    userDataExportSchema, userDataExportTargetSchema,
    type BackupSnapshot, type ConnectorStateExport, type ConnectorStateExportQuery,
    type ConnectorStateExportScope, type ConnectorStateImportCommand,
    type ConnectorStateImportResult, type ConnectorStateNamespaceSummary,
    type EventEnvelope, type EventSnapshot, type HealthResponse,
    type ServiceError, type ServiceErrorCode, type SnapshotRequiredPayload, type SseEvent,
    type StorageStats, type UserDataExport, type UserDataExportTarget,
} from "./platform.js";
export {
    feedItemSchema, feedPageSchema, feedQuerySchema, searchPageSchema, searchQuerySchema, searchResultSchema,
    type FeedItem, type FeedPage, type FeedQuery, type SearchPage, type SearchQuery, type SearchResult,
} from "./search.js";
export {
    entryDetailSchema, entryListItemSchema, entryListQuerySchema, entryPageSchema,
    entryRelatedStorySchema, entryRelationProvenanceSchema, entryRelationSchema,
    entryRelationTypeSchema, entryRevisionSnapshotSchema, entryStoryLinkProvenanceSchema,
    entryStoryRelationTypeSchema, linkEntryRelationCommandSchema, observationSnapshotSchema,
    revisionDetailSchema, storyEvidenceSchema, unlinkEntryRelationCommandSchema,
    type EntryDetail, type EntryListItem, type EntryListQuery,
    type EntryPage, type EntryRelatedStory, type EntryRelation,
    type EntryRelationProvenance, type EntryRelationType, type EntryRevisionSnapshot,
    type EntryStoryLinkProvenance, type EntryStoryRelationType,
    type LinkEntryRelationCommand, type ObservationSnapshot,
    type RevisionDetail, type StoryEvidence, type UnlinkEntryRelationCommand,
} from "./entry-relation.js";
export {
    labelRefSchema, linkEntryStoryCommandSchema, mergeStoriesCommandSchema,
    migrateStoryUserStateCommandSchema, moveEntryToStoryCommandSchema, splitStoryCommandSchema,
    storyDetailSchema, storyEntitySummarySchema, storyKeyFactSchema, storySplitSuccessorSchema,
    storySplitSuccessorMaxCount, storySplitSuccessorMinCount,
    storySuccessorSchema, storyTimeRangeSchema, storyTopicSchema,
    storyUserStateMigrationCountsSchema,
    storyUserStateMigrationResultSchema, unlinkEntryStoryCommandSchema,
    updateStoryRevisionCommandSchema,
    type LabelRef, type LinkEntryStoryCommand, type MergeStoriesCommand,
    type MigrateStoryUserStateCommand, type MoveEntryToStoryCommand, type SplitStoryCommand,
    type StoryDetail, type StoryEntitySummary, type StoryKeyFact, type StorySplitSuccessor,
    type StorySuccessor, type StoryTimeRange,
    type StoryTopic, type StoryUserStateMigrationCounts, type StoryUserStateMigrationResult,
    type UnlinkEntryStoryCommand, type UpdateStoryRevisionCommand,
} from "./story.js";
export {
    storySubtypePageSchema, storySubtypeQuerySchema, storySubtypeSchema,
    storySubtypeStatusSchema, type StorySubtype, type StorySubtypePage, type StorySubtypeQuery,
    type StorySubtypeStatus,
} from "./story-subtype.js";
export {
    addTopicMemberCommandSchema, createTopicCommandSchema, mergeTopicsCommandSchema,
    removeTopicMemberCommandSchema, restoreTopicMemberCommandSchema, topicDetailSchema,
    topicMemberRoleSchema, topicMemberSchema, topicPageSchema, topicSummarySchema,
    updateTopicCommandSchema, updateTopicMemberRoleCommandSchema, type AddTopicMemberCommand,
    type CreateTopicCommand, type MergeTopicsCommand, type RemoveTopicMemberCommand,
    type RestoreTopicMemberCommand, type TopicDetail, type TopicMember, type TopicMemberRole,
    type TopicPage, type TopicSummary, type UpdateTopicCommand,
    type UpdateTopicMemberRoleCommand,
} from "./topic.js";
export {
    addEntityAliasCommandSchema, createEntityCommandSchema, createEntityRelationCommandSchema,
    entityDetailSchema, entityLinkProvenanceSchema, entityPageSchema, entityRelationSchema,
    entityRelationTypeSchema, entitySchema, entityStoryLinkSchema, entitySummarySchema,
    entityTypeSchema, linkStoryEntityCommandSchema, removeEntityAliasCommandSchema,
    removeEntityRelationCommandSchema, unlinkStoryEntityCommandSchema,
    updateEntityCommandSchema, type AddEntityAliasCommand, type CreateEntityCommand,
    type CreateEntityRelationCommand, type Entity, type EntityDetail,
    type EntityLinkProvenance, type EntityPage, type EntityRelation, type EntityRelationType,
    type EntityStoryLink, type EntitySummary, type EntityType, type LinkStoryEntityCommand,
    type RemoveEntityAliasCommand, type RemoveEntityRelationCommand,
    type UnlinkStoryEntityCommand, type UpdateEntityCommand,
} from "./entity.js";
export {
    annotationListSchema, annotationSchema, annotationTargetQuerySchema,
    collectionDetailSchema, collectionItemCommandSchema, collectionListSchema,
    collectionSummarySchema, createAnnotationCommandSchema, createCollectionCommandSchema,
    createLabelCommandSchema, createSavedViewCommandSchema, favoriteCommandSchema,
    favoriteItemSchema, favoriteListSchema, favoriteTargetTypeSchema,
    labelAssignmentCommandSchema, labelDetailSchema, labelItemSchema, labelListSchema,
    savedViewConditionsSchema, savedViewListSchema, savedViewSchema, targetTypeSchema,
    updateAnnotationCommandSchema, updateCollectionCommandSchema, updateLabelCommandSchema,
    updateSavedViewCommandSchema,
    userOrganizationAckSchema, type Annotation, type AnnotationList,
    type AnnotationTargetQuery, type CollectionDetail, type CollectionItemCommand,
    type CollectionList, type CollectionSummary, type CreateAnnotationCommand,
    type CreateCollectionCommand, type CreateLabelCommand, type CreateSavedViewCommand,
    type FavoriteCommand, type FavoriteItem, type FavoriteList, type FavoriteTargetType,
    type LabelAssignmentCommand, type LabelDetail, type LabelItem, type LabelList,
    type SavedView, type SavedViewConditions, type SavedViewList, type TargetType,
    type UpdateAnnotationCommand, type UpdateCollectionCommand, type UpdateLabelCommand,
    type UpdateSavedViewCommand,
    type UserOrganizationAck,
} from "./user-organization.js";
export {
    blockConfigSchemaFor, blockConfigSchemas, blockTypeSchema, boardBlockSchema,
    boardCommandAckSchema, boardDetailSchema, boardListSchema, boardSectionSchema,
    boardSummarySchema, createBlockCommandSchema, createBoardCommandSchema,
    createSectionCommandSchema, moveBlockCommandSchema, pinSpotlightCommandSchema,
    setBlockVisibilityCommandSchema, spotlightPlacementListSchema, spotlightPlacementSchema,
    spotlightTargetTypeSchema, updateBlockConfigCommandSchema, updateBoardCommandSchema,
    updateSectionCommandSchema, type ArtifactListBlockConfig, type BlockType, type BoardBlock, type BoardCommandAck,
    type BoardDetail, type BoardList, type BoardSection, type BoardSummary,
    type CollectionBlockConfig, type CreateBlockCommand, type CreateBoardCommand,
    type CreateSectionCommand, type FeedBlockConfig, type MoveBlockCommand,
    type PinSpotlightCommand, type SetBlockVisibilityCommand, type SourceHealthBlockConfig,
    type SpotlightBlockConfig, type SpotlightPlacement, type SpotlightPlacementList,
    type TopicListBlockConfig, type UpdateBlockConfigCommand, type UpdateBoardCommand,
    type WorkspaceListBlockConfig,
    type UpdateSectionCommand,
} from "./board.js";

export {
    agentInvocationBudgetSchema, agentInvocationInputSchema, agentInvocationMessageSchema,
    agentInvocationOutputSchema, agentInvocationToolCallSchema, agentInvocationToolSchema,
    agentInvocationUsageSchema, agentInvocationV2InputSchema,
    type AgentInvocationBudget, type AgentInvocationInput, type AgentInvocationMessage,
    type AgentInvocationOutput, type AgentInvocationTool, type AgentInvocationToolCall,
    type AgentInvocationUsage, type AgentInvocationV2Input,
} from "./agent.js";

export {
    createModelProviderCommandSchema, updateModelProviderCommandSchema, modelProviderSnapshotSchema,
    modelProviderOperationSnapshotSchema, modelProviderPageSchema,
    createConfiguredModelCommandSchema, updateConfiguredModelCommandSchema, configuredModelSnapshotSchema, configuredModelPageSchema,
    createProviderModelDiscoveryCommandSchema, providerModelDiscoveryCandidateSchema,
    providerModelDiscoveryErrorCodeSchema, providerModelDiscoverySnapshotSchema,
    type CreateModelProviderCommand, type UpdateModelProviderCommand, type ModelProviderSnapshot,
    type ModelProviderOperationSnapshot, type ModelProviderPage,
    type CreateConfiguredModelCommand, type UpdateConfiguredModelCommand, type ConfiguredModelSnapshot, type ConfiguredModelPage,
    type CreateProviderModelDiscoveryCommand, type ProviderModelDiscoveryCandidate,
    type ProviderModelDiscoveryErrorCode, type ProviderModelDiscoverySnapshot,
} from "./provider-model.js";

export {
    storyAgentTaskSchema, storyAgentSourceBindingSchema, storyAgentRequestSchema, storyAgentProposalSchema,
    storyAgentGenerationRequestSchema, storyAgentGenerationSchema, type StoryAgentGenerationRequest, type StoryAgentGeneration,
    storyAgentCandidateSchema, storyAgentCandidateRecordSchema, storyAgentCandidateListItemSchema,
    storyAgentCandidateListSchema, storyAgentCandidateDecisionSchema,
    type StoryAgentCandidateRecordContract, type StoryAgentCandidateListItem, type StoryAgentCandidateList,
    type StoryAgentTask, type StoryAgentSourceBinding,
    type StoryAgentProposal, type StoryAgentCandidate,
} from "./story-agent.js";

export {
    actionDefinitionSchema, actionDescriptorSchema, actionErrorCodeSchema,
    actionExecutionSchema, actionKindSchema, actionManifestSchema, actionRefSchema,
    blobRefSchema, executionPlacementSchema, ingestTriggerEvidenceSchema,
    ingestTriggerKindSchema, libraryIngestInputSchema,
    knowledgeEnqueuePostIngestInputSchema, knowledgeEnqueuePostIngestOutputSchema,
    libraryIngestOutputSchema, mediaRetryApplyInputSchema, mediaRetryApplyOutputSchema,
    mediaRetryFetchInputSchema, mediaRetryFetchOutputSchema, mediaRetryOutcomeSchema,
    mediaRetryPolicySnapshotSchema, normalizedAssetInputSchema, normalizedIngestItemSchema,
    postIngestKnowledgeCandidateSchema,
    parseActionRef, retryPolicySchema, sourceCheckpointInputSchema,
    sourceCheckpointOutputSchema, sourceFetchInputSchema, sourceFetchOutputSchema,
    type ActionDefinition, type ActionDescriptor, type ActionErrorCode, type ActionExecution,
    type ActionKind, type ActionManifest, type ActionRef, type BlobRef,
    type ExecutionPlacement, type IngestTriggerEvidence, type IngestTriggerKind, type JsonValue,
    type KnowledgeEnqueuePostIngestInput, type KnowledgeEnqueuePostIngestOutput,
    type LibraryIngestInput,
    type LibraryIngestOutput, type MediaRetryApplyInput, type MediaRetryApplyOutput,
    type MediaRetryFetchInput, type MediaRetryFetchOutput, type MediaRetryOutcomeContract,
    type MediaRetryPolicySnapshot, type NormalizedAssetInputContract,
    type NormalizedIngestItemContract, type ParsedActionRef, type RetryPolicy,
    type PostIngestKnowledgeCandidate,
    type SourceCheckpointInput, type SourceCheckpointOutput, type SourceFetchInput,
    type SourceFetchOutput,
} from "./action.js";

export * from "./workspace.js";
export * from "./read-state.js";

/** HTTP 传输层（原 @cosmos/transport-http）：视图/命令 schema 的唯一实现包内门面。 */
export type { CosmosEventSource, HttpCosmosClientOptions, StoryDeepReadClient } from "./http/types.js";
export { CosmosTransportError } from "./http/types.js";

import { WorkspacesClient } from "./http/client-workspaces.js";

/**
 * 产品 API 的 HTTP 客户端。实现按资源域拆在继承链上（
 * `HttpCosmosClientBase` → 平台 → 来源 → 内容 → 用户组织 → 看板 → Provider/model → ConfiguredModel → SystemConfig → Workspaces），
 * 本文件只做门面：消费方与导出面与拆分前一致。
 */
export class HttpCosmosClient extends WorkspacesClient {}
