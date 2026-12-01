import { z } from "zod";
import {
    aiHotSourceConfigSchema,
    bilibiliSearchSourceConfigSchema,
    bilibiliSourceConfigSchema,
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
} from "@cosmos/plugin-sdk";

export {
    aiHotSourceConfigSchema,
    bilibiliSearchSourceConfigSchema,
    bilibiliSourceConfigSchema,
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
};

export const protocolVersion = "v1" as const;

export const contentKindSchema = z.enum([
    "post",
    "article",
    "video",
    "audio",
    "image",
    "comment",
    "listing",
]);
export type ContentKind = z.infer<typeof contentKindSchema>;

/**
 * 发现渠道（ING-004）的 wire 形状。语义 owner 是 `@cosmos/domain` 的 `discoveryChannels`
 * （由连接器在域层声明），这里只负责跨 HTTP / Workflow JSON 边界的取值校验。
 */
export const discoveryChannelSchema = z.enum([
    "account",
    "recommendation",
    "search",
    "announcement",
    "email",
    "manual",
    "related",
    "agent",
    "unknown",
]);
export type DiscoveryChannel = z.infer<typeof discoveryChannelSchema>;

export const publisherKindSchema = z.enum([
    "user",
    "channel",
    "subreddit",
    "official-account",
    "org",
    "unknown",
]);
export type PublisherKind = z.infer<typeof publisherKindSchema>;

const nullableTrimmedStringSchema = z.preprocess(
    (value) => typeof value === "string" ? value.trim() || null : value,
    z.string().min(1).nullable(),
);

export const publisherMetricsSchema = z.object({
    followers: z.number().finite().nullable().optional(),
    following: z.number().finite().nullable().optional(),
    statuses: z.number().finite().nullable().optional(),
    voteup: z.number().finite().nullable().optional(),
    reliable: z.enum(["high", "low", "unknown"]).optional(),
});
export type PublisherMetrics = z.infer<typeof publisherMetricsSchema>;

export const publisherSchema = z.object({
    platformId: nullableTrimmedStringSchema,
    name: z.string().trim().min(1),
    handle: nullableTrimmedStringSchema,
    profileUrl: nullableTrimmedStringSchema,
    kind: publisherKindSchema,
    metrics: publisherMetricsSchema.nullable().optional(),
});
export type Publisher = z.infer<typeof publisherSchema>;

export const temporalPrecisionSchema = z.enum([
    "second",
    "minute",
    "hour",
    "day",
    "week",
    "month",
    "year",
    "unknown",
]);
export type TemporalPrecision = z.infer<typeof temporalPrecisionSchema>;

export const temporalFallbackSchema = z.object({
    raw: z.string().min(1),
    lowerBound: z.string().datetime({ offset: true }),
    precision: temporalPrecisionSchema,
    timezone: z.string().nullable(),
    confidence: z.enum(["high", "inferred", "uncertain"]),
});
export type TemporalFallback = z.infer<typeof temporalFallbackSchema>;

export const temporalValueSchema = z.object({
    exact: z.string().datetime({ offset: true }).nullable(),
    exactPrecision: z.literal("second").nullable(),
    fallback: temporalFallbackSchema.nullable(),
}).refine((value) => {
    return value.exact !== null || value.fallback !== null;
}, "TemporalValue must contain exact or fallback time data.");
export type TemporalValue = z.infer<typeof temporalValueSchema>;

export const contentMetricsSchema = z.object({
    values: z.object({
        likes: z.number().finite().nullable().optional(),
        views: z.number().finite().nullable().optional(),
        reposts: z.number().finite().nullable().optional(),
        comments: z.number().finite().nullable().optional(),
        collects: z.number().finite().nullable().optional(),
        score: z.number().finite().nullable().optional(),
    }),
    raw: z.record(z.string(), z.string()),
    reliability: z.enum(["high", "low", "unknown"]),
    capturedAt: z.string().datetime({ offset: true }),
});
export type ContentMetrics = z.infer<typeof contentMetricsSchema>;

/** Idempotency keys share one wire budget across commands and headers. */
export const idempotencyKeySchema = z.string().trim().min(1).max(300);


/**
 * Managed write-side reason codes for degraded assets (ADR-0015 decision 2).
 * Read-side projections stay lenient so an unknown future value degrades instead
 * of breaking the Asset snapshot.
 */
export const assetErrorCodes = [
    "timeout",
    "network",
    "http_error",
    "budget_run",
    "budget_file",
    "not_image",
    "security_blocked",
    "invalid_url",
    "retention_expired",
    "unknown",
] as const;
export const assetErrorCodeSchema = z.enum(assetErrorCodes);
export type AssetErrorCode = z.infer<typeof assetErrorCodeSchema>;

/** Degraded states the retry step may attempt again (ADR-0015 decision 2). */
export const retryableAssetErrorCodes = [
    "timeout",
    "network",
    "http_error",
    "budget_run",
] as const satisfies readonly AssetErrorCode[];

export const triggerIntervalSchema = z.coerce.number().int().min(1_000).max(31 * 24 * 60 * 60 * 1_000);

export const createSourceCommandSchema = z.object({
    name: z.string().trim().min(1).max(200),
    sourceDefinitionRef: sourceDefinitionRefSchema,
    operationId: sourceOperationIdSchema,
    config: z.unknown(),
    /** Optional schedule interval; creates a schedule TriggerBinding (ADR-0018). */
    scheduleIntervalMs: triggerIntervalSchema.optional(),
    /**
     * 可选的连接绑定（ADR-0017）。连接归采集计划（ADR-0023 决策 2），但创建命令在
     * 同一步里建出来源与默认计划，所以这里接受它——与 `scheduleIntervalMs` 同例，
     * 避免「先建目标再补连接」这种会留下半成品的两步流程。
     */
    connectionId: z.string().trim().min(1).max(100).nullable().optional(),
}).strict();
export type CreateSourceCommand = z.infer<typeof createSourceCommandSchema>;

/**
 * 采集目标自身的可写字段（ADR-0023 决策 2 的字段边界）：来源只拥有名字（内容出处的
 * 名字）与目标配置。连接、调度、媒体预算与启用状态都归采集计划，写入口是
 * `PATCH /collection-plans/{id}`——同一个事实不设第二个写入口。
 */
export const updateSourceCommandSchema = z.object({
    baseRevisionId: sourceRevisionIdSchema,
    name: z.string().trim().min(1).max(200).optional(),
    config: z.unknown().optional(),
}).strict();
export type UpdateSourceCommand = z.infer<typeof updateSourceCommandSchema>;

/**
 * 删除来源（AUT-001）。删除只移除来源配置与调度绑定：已录入的 Entry/Observation/Revision
 * 保留（需求验收把「删除凭据、停用来源、删除历史数据」定为三个独立动作）。
 */
export const deleteSourceCommandSchema = z.object({
    baseRevisionId: sourceRevisionIdSchema,
    actor: z.string().trim().min(1).max(100).nullish(),
    reason: z.string().trim().min(1).max(1000).nullish(),
}).strict();
export type DeleteSourceCommand = z.infer<typeof deleteSourceCommandSchema>;

export const sourceProbeResultSchema = z.object({
    sourceId: z.string(),
    connectorId: z.string(),
    itemCount: z.number().int().nonnegative(),
    nextCursorAvailable: z.boolean(),
    checkedAt: z.string(),
});
export type SourceProbeResult = z.infer<typeof sourceProbeResultSchema>;

export const sourceTestResultSchema = sourceProbeResultSchema;
export type SourceTestResult = SourceProbeResult;

export const ingestCommandSchema = z.object({
    sourceId: z.string().min(1),
    triggerKind: z.enum(["manual", "schedule", "webhook"]).default("manual"),
    idempotencyKey: idempotencyKeySchema.optional(),
});
export type IngestCommand = z.input<typeof ingestCommandSchema>;


/** Current source projection, including mutable run diagnostics. */
export const sourceSnapshotSchema = sourceExecutionSnapshotSchema.extend({
    lastRunAt: z.string().nullable(),
    lastError: z.string().nullable(),
    /**
     * 计划派生的只读投影（ADR-0023 决策 2）：v1 计划与采集目标一对一，来源读投影
     * 带上计划的 CAS 凭据与计划自有字段，让既有产品入口能作用到这些事实的所有者，
     * 而不必再查一次计划。计划 id 在基类里（执行路径也要用）。
     */
    planRevisionId: sourceRevisionIdSchema,
    /** 所属计划的连接引用（ADR-0017）；未认证来源的计划没有连接。 */
    connectionId: z.string().nullable(),
    /** 所属计划的调度间隔；没有调度绑定时为 null（只手动触发）。 */
    scheduleIntervalMs: z.number().int().positive().nullable(),
});
export type SourceSnapshot = z.infer<typeof sourceSnapshotSchema>;

/**
 * Reusable login/authorization on an external platform (ADR-0017). The DTO
 * exposes identity, scope, status and an opaque `secretRef`; the credential
 * body never appears here or in any config/Job/Event/log.
 */
export const connectionStatusSchema = z.enum(["active", "revoked", "expired", "error"]);
export type ConnectionStatus = z.infer<typeof connectionStatusSchema>;

export const connectionInstanceSchema = z.object({
    id: z.string(),
    name: z.string(),
    connectorId: z.string(),
    account: z.string().nullable(),
    scopeJson: z.string().nullable(),
    /**
     * 适配器的**非秘密**配置（Proposal connection-login-lifecycle-v1 决定 1），与
     * `scopeJson` 同形是 JSON 文本。凭证永远不在这里——`secretRef` 只是不透明引用。
     */
    configJson: z.string().nullable(),
    status: connectionStatusSchema,
    secretRef: z.string().nullable(),
    lastError: z.string().nullable(),
    /**
     * 最近一次登录探测的时间（Proposal connection-login-lifecycle-v1 决定 2）；从未探测为 null。
     * 它由探测回写，不走公开的更新命令。
     */
    lastCheckedAt: z.string().nullable(),
    /**
     * 乐观版本（API 0009「Connection 与 invocation 版本」）：每次模型连接写入递增，
     * 更换选择时用它挡住覆盖。外部平台连接也有版本，只是它们的命令不接受期望值。
     */
    version: z.number().int().positive(),
    /**
     * 该连接使用的本地模型配置 ID（同上）；只有 `cosmos.agent` 会填，其它连接恒为 null。
     * Provider 由模型归属推导，不在连接上重复保存。
     */
    modelId: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
}).strict();
export type ConnectionInstance = z.infer<typeof connectionInstanceSchema>;

/** `cosmos.agent` 是 Cosmos 的模型连接种类，不是外部服务商标识（API 0009）。 */
export const MODEL_CONNECTION_CONNECTOR_ID = "cosmos.agent" as const;

export const createConnectionCommandSchema = z.object({
    name: z.string().trim().min(1).max(200),
    connectorId: z.string().trim().min(1).max(100),
    account: z.string().trim().max(200).nullable().optional(),
    scopeJson: z.string().max(4000).nullable().optional(),
    configJson: z.string().max(4000).nullable().optional(),
    secretRef: z.string().trim().min(1).max(300).nullable().optional(),
    modelId: z.string().trim().min(1).max(200).optional(),
}).strict().superRefine((value, context) => {
    if (value.connectorId === MODEL_CONNECTION_CONNECTOR_ID) {
        // 模型连接必须有模型；凭证属于 Provider，连接上出现 secretRef 就是所有权越界
        // （显式传 null 也算，因为那会让调用方以为「这里本来能放凭证」）。
        if (value.modelId === undefined) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["modelId"],
                message: "A model connection requires a model.",
            });
        }
        if (Object.hasOwn(value, "secretRef")) {
            context.addIssue({
                code: z.ZodIssueCode.custom,
                path: ["secretRef"],
                message: "A model connection must not carry its own credential.",
            });
        }
        return;
    }
    // 其它连接没有本地模型可选；写进来只会让人以为它被忽略了。
    if (value.modelId !== undefined) {
        context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["modelId"],
            message: "Only a model connection selects a model.",
        });
    }
});
export type CreateConnectionCommand = z.infer<typeof createConnectionCommandSchema>;

export const updateConnectionCommandSchema = z.object({
    name: z.string().trim().min(1).max(200).optional(),
    status: connectionStatusSchema.optional(),
    configJson: z.string().max(4000).nullable().optional(),
    secretRef: z.string().trim().min(1).max(300).nullable().optional(),
    lastError: z.string().max(500).nullable().optional(),
    /**
     * 模型连接更换选择时必填（由调用方按 connectorId 判定，见 application 的
     * `validateConnectionUpdate`）：合同层无法从更新命令里看到 connectorId。
     */
    expectedVersion: z.number().int().positive().optional(),
    /** 省略表示保留，`null` 表示解除选择，非空 ID 表示更换。 */
    modelId: z.string().trim().min(1).max(200).nullable().optional(),
}).strict();
export type UpdateConnectionCommand = z.infer<typeof updateConnectionCommandSchema>;

/**
 * First-class trigger (ADR-0018). ADR-0024 adds webhook as the only remaining
 * Phase 2 form; internal-event, condition and upstream-workflow triggers stay
 * deferred to Phase 3, so the binding kind must not grow silently.
 */
export const triggerKindSchema = z.enum(["schedule", "manual", "webhook"]);
export type TriggerKind = z.infer<typeof triggerKindSchema>;

export const triggerConfigSchema = z.object({
    intervalMs: triggerIntervalSchema.optional(),
}).strict();
export type TriggerConfig = z.infer<typeof triggerConfigSchema>;

export const triggerBindingSchema = z.object({
    id: z.string(),
    sourceId: z.string(),
    kind: triggerKindSchema,
    config: triggerConfigSchema,
    enabled: z.boolean(),
    revisionId: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
}).strict();
export type TriggerBinding = z.infer<typeof triggerBindingSchema>;
