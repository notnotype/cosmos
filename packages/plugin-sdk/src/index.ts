/**
 * `@cosmos/plugin-sdk` 入口：只做导出与模块地图，不放实现。
 * 公共面由 `entry-surface.txt` 冻结、`test/entry-contract.test.ts` 看守。
 */

export {
    noopLogger,
    resolveLogger,
    type LoggerContext,
    type LoggerPort,
} from "./logger.js";

export {
    createTemporalValue,
    temporalPrecisions,
    temporalProjection,
    type TemporalConfidence,
    type TemporalFallback,
    type TemporalPrecision,
    type TemporalValue,
} from "./temporal.js";

export {
    type ContentBlock,
    type ContentBlockData,
    type ContentInline,
    type ContentSource,
    type StructuredSourceBlock,
} from "./content-source.js";

export {
    contentKinds,
    discoveryChannels,
    normalizePublisher,
    publisherKinds,
    type ContentKind,
    type ContentMetrics,
    type DiscoveryChannel,
    type NormalizedAssetInput,
    type NormalizedIngestItem,
    type Publisher,
    type PublisherKind,
    type PublisherMetrics,
} from "./content.js";

export {
    aiHotSourceConfigSchema,
    bilibiliSearchSourceConfigSchema,
    bilibiliSourceConfigSchema,
    connectorDescriptorSchema,
    fixtureRssSourceConfigSchema,
    getSourceConfigurationSchema,
    knowledgePolicyLimits,
    knowledgePolicyTaskSchema,
    mediaPolicyCeilings,
    mediaPolicyImagesSchema,
    mediaRetryCeiling,
    mediaRetryPolicySchema,
    openCliProfileSchema,
    rssSourceConfigSchema,
    sourceConfigSchema,
    sourceConfigurationSchemas,
    sourceConnectionProjectionSchema,
    sourceConnectorIdSchema,
    sourceDefinitionRefSchema,
    sourceExecutionSnapshotSchema,
    sourceKindSchema,
    sourceKnowledgePolicySchema,
    sourceMediaPolicySchema,
    sourceOperationConfigurationSchemas,
    sourceOperationIdSchema,
    sourceRevisionIdSchema,
    type AiHotSourceConfig,
    type BilibiliSearchSourceConfig,
    type BilibiliSourceConfig,
    type ConnectorDescriptor,
    type FixtureRssSourceConfig,
    type KnowledgePolicyTask,
    type MediaPolicyImages,
    type MediaRetryPolicy,
    type RssSourceConfig,
    type SourceConfig,
    type SourceConnectionProjection,
    type SourceConnectorId,
    type SourceDefinitionRef,
    type SourceExecutionSnapshot,
    type SourceKind,
    type SourceKnowledgePolicy,
    type SourceMediaPolicy,
    type SourceOperationId,
    type SourceRevisionId,
} from "./source-schemas.js";

export {
    ConnectorExecutionError,
    ConnectorRegistry,
    mediaDownloadCapability,
    type ConnectionConnectorResolver,
    type ConnectorAuthorizationProbe,
    type ConnectorErrorCode,
    type ConnectorResolver,
    type ConnectorStateEntry,
    type ConnectorStateHandle,
    type IngestConnector,
    type JsonValue,
} from "./connector.js";
