import { z } from "zod";

/**
 * Legacy runtime connector-family key. New Product API commands use
 * sourceDefinitionRef; kind remains in execution snapshots during migration.
 */
export const sourceKindSchema = z.string().trim().min(1).max(100);
export type SourceKind = z.infer<typeof sourceKindSchema>;

export const sourceDefinitionRefSchema = z.string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^source\.[A-Za-z0-9._-]+@[1-9][0-9]*$/);
export type SourceDefinitionRef = z.infer<typeof sourceDefinitionRefSchema>;

export const sourceOperationIdSchema = z.string().trim().min(1).max(100);
export type SourceOperationId = z.infer<typeof sourceOperationIdSchema>;

export const sourceConnectorIdSchema = z.string().trim().min(1).max(100);
export type SourceConnectorId = z.infer<typeof sourceConnectorIdSchema>;

export const sourceRevisionIdSchema = z.string().trim().min(1).max(300);
export type SourceRevisionId = z.infer<typeof sourceRevisionIdSchema>;

/**
 * Connector transports speak HTTP(S) only; rejecting other schemes at the
 * contract boundary keeps file:, data:, ftp: URLs out of server-side fetches.
 */
const httpFeedUrlSchema = z.string().url().refine((value) => {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
}, { message: "feedUrl must be an http or https URL." });

// Schedule is a first-class TriggerBinding now (ADR-0018); config no longer
// carries scheduleIntervalMs. The anchor stays empty so the config schemas keep
// a stable spread shape.
const scheduleConfigShape = {};

/**
 * Ceilings for the per-source media policy (ADR-0014 decision 2). They equal
 * the global defaults: a source may tighten its own budget but never raise it
 * above the resource line frozen by ADR-0005. The acquirer reads the same
 * values as its runtime defaults.
 */
export const mediaPolicyCeilings = {
    maxFileBytes: 10 * 1024 * 1024,
    maxRunBytes: 50 * 1024 * 1024,
} as const;

export const mediaPolicyImagesSchema = z.enum(["download", "metadata_only"]);
export type MediaPolicyImages = z.infer<typeof mediaPolicyImagesSchema>;

/** Attempt ceiling shared by the schema bound and the application default (ADR-0015 decision 3). */
export const mediaRetryCeiling = 10;

/**
 * Per-source retry policy. `maxAttempts` counts the first download too, so 1
 * means "never retry" and 0 disables the candidate query entirely.
 */
export const mediaRetryPolicySchema = z.object({
    maxAttempts: z.coerce.number().int().min(0).max(mediaRetryCeiling).optional(),
}).strict();
export type MediaRetryPolicy = z.infer<typeof mediaRetryPolicySchema>;

/** Per-source media policy; every field is optional and falls back to the global default. */
export const sourceMediaPolicySchema = z.object({
    images: mediaPolicyImagesSchema.optional(),
    maxFileBytes: z.coerce.number().int()
        .min(64 * 1024)
        .max(mediaPolicyCeilings.maxFileBytes)
        .optional(),
    maxRunBytes: z.coerce.number().int()
        .min(1024 * 1024)
        .max(mediaPolicyCeilings.maxRunBytes)
        .optional(),
    retry: mediaRetryPolicySchema.optional(),
    /** Saved-media retention; absent or 0 keeps media forever (ADR-0015 decision 6). */
    retentionDays: z.coerce.number().int().min(0).max(3650).optional(),
}).strict();
export type SourceMediaPolicy = z.infer<typeof sourceMediaPolicySchema>;

/** Per-plan post-ingest automatic knowledge policy bounds. */
export const knowledgePolicyLimits = {
    defaultMaxStoriesPerRun: 3,
    maxStoriesPerRun: 20,
} as const;

export const knowledgePolicyTaskSchema = z.enum([
    "story.summarize",
    "story.extract-relations",
    "story.review-content-quality",
]);
export type KnowledgePolicyTask = z.infer<typeof knowledgePolicyTaskSchema>;

/** Per-plan post-ingest automatic understanding policy; opt-in and non-blocking. */
export const sourceKnowledgePolicySchema = z.object({
    enabled: z.boolean(),
    task: knowledgePolicyTaskSchema.default("story.summarize"),
    maxStoriesPerRun: z.coerce.number().int()
        .min(1)
        .max(knowledgePolicyLimits.maxStoriesPerRun)
        .default(knowledgePolicyLimits.defaultMaxStoriesPerRun),
    includeRevised: z.boolean().default(false),
}).strict();
export type SourceKnowledgePolicy = z.infer<typeof sourceKnowledgePolicySchema>;

/**
 * 采集目标的配置。媒体预算**不在**这里：它归采集计划（ADR-0023 决策 2 的字段边界），
 * 读取方是 `CollectionPlan.mediaPolicyJson`，写入口是 `PATCH /collection-plans/{id}`。
 */
export const sourceConfigSchema = z.object({
    feedUrl: z.string().url().optional(),
    fixturePath: z.string().min(1).optional(),
    ...scheduleConfigShape,
}).passthrough();
export type SourceConfig = z.infer<typeof sourceConfigSchema>;

export const rssSourceConfigSchema = z.object({
    feedUrl: httpFeedUrlSchema,
    ...scheduleConfigShape,
}).strict();
export type RssSourceConfig = z.infer<typeof rssSourceConfigSchema>;

export const fixtureRssSourceConfigSchema = z.object({
    fixturePath: z.string().min(1).optional(),
    ...scheduleConfigShape,
}).strict();
export type FixtureRssSourceConfig = z.infer<typeof fixtureRssSourceConfigSchema>;

/**
 * OpenCLI profile 的格式规则。profile 从来源配置搬到连接的 `configJson`
 * （Proposal connection-login-lifecycle-v1 决定 1），但格式规则的**唯一出处**留在这里：
 * 连接器读连接配置时用它，避免同一条规则在适配器与合同两处漂移。
 */
export const openCliProfileSchema = z.string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z0-9._-]+$/);

/**
 * `feed` 需要登录态这件事不再由来源配置表达：profile 已不在 config 里，校验发生在
 * 连接器读到连接投影之后（Proposal 决定 1；见 Task 22 切片 4a 记录的后果）。
 */
export const bilibiliSourceConfigSchema = z.object({
    schemaVersion: z.coerce.number().int().positive().default(1),
    mode: z.enum(["hot", "feed"]),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    ...scheduleConfigShape,
}).strict();
export type BilibiliSourceConfig = z.infer<typeof bilibiliSourceConfigSchema>;

/**
 * Bilibili 第二个 operation（`search`）的用户配置：搜索要一个查询词，`fetch` 的 mode/limit
 * 对它没有意义——这正是「按 operation 声明配置 schema」要解决的事（EXT-006）。搜索匿名
 * 可用，所以它**不要求连接**（对比 `fetch` 的 mode=feed）。
 */
export const bilibiliSearchSourceConfigSchema = z.object({
    schemaVersion: z.coerce.number().int().positive().default(1),
    query: z.string().trim().min(1).max(200),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    ...scheduleConfigShape,
}).strict();
export type BilibiliSearchSourceConfig = z.infer<typeof bilibiliSearchSourceConfigSchema>;

export const aiHotSourceConfigSchema = z.object({
    schemaVersion: z.coerce.number().int().positive().default(1),
    ...scheduleConfigShape,
}).strict();
export type AiHotSourceConfig = z.infer<typeof aiHotSourceConfigSchema>;

/**
 * Canonical configuration schemas keyed by the versioned source definition ref.
 * The Product API boundary validates against these so connector-specific rules
 * (e.g. a Bilibili feed profile) cannot drift from the manifest's published
 * JSON Schema projection, which intentionally stays descriptive.
 */
export const sourceConfigurationSchemas = {
    "source.rss@1": rssSourceConfigSchema,
    "source.fixture-rss@1": fixtureRssSourceConfigSchema,
    "source.bilibili@1": bilibiliSourceConfigSchema,
    "source.aihot@1": aiHotSourceConfigSchema,
} as const;

/**
 * 按 operation 覆盖定义级配置 schema（EXT-006）。一个 Adapter 的第二个 operation 往往要
 * 用户填完全不同的东西（Bilibili 的 `search` 要查询词），所以「用户可填配置」不能只有一份；
 * 未登记的 operation 回退定义级那份（`bilibili.fetch` 就是这种：它沿用 mode/limit）。
 */
export const sourceOperationConfigurationSchemas: Record<
    string,
    Record<string, z.ZodTypeAny>
> = {
    "source.bilibili@1": { search: bilibiliSearchSourceConfigSchema },
};

export function getSourceConfigurationSchema(
    sourceDefinitionRef: string,
    operationId?: string,
): z.ZodTypeAny | null {
    if (operationId !== undefined) {
        const override = sourceOperationConfigurationSchemas[sourceDefinitionRef]?.[operationId];
        if (override) {
            return override;
        }
    }
    return sourceConfigurationSchemas[sourceDefinitionRef as keyof typeof sourceConfigurationSchemas] ?? null;
}

/**
 * 冻结进执行快照的连接投影（Proposal connection-login-lifecycle-v1 决定 1）。只带身份与
 * 非秘密适配器配置；`status`/`lastError` 这类活诊断**不进**——AUT-016 要求排队后改连接
 * 配置不改变已创建 Run 的输入，而活诊断冻下来只会误导后来读它的人。
 */
export const sourceConnectionProjectionSchema = z.object({
    id: z.string(),
    connectorId: z.string(),
    configJson: z.string().nullable(),
}).strict();
export type SourceConnectionProjection = z.infer<typeof sourceConnectionProjectionSchema>;

/** Immutable source data captured when a workflow is enqueued. */
export const sourceExecutionSnapshotSchema = z.object({
    id: z.string(),
    name: z.string(),
    sourceDefinitionRef: sourceDefinitionRefSchema,
    operationId: sourceOperationIdSchema,
    connectorId: sourceConnectorIdSchema,
    /** Migration-era runtime projection; not accepted by Product API commands. */
    kind: sourceKindSchema,
    config: sourceConfigSchema,
    enabled: z.boolean(),
    /**
     * 所属计划（ADR-0023 决策 2）。入队时固化：checkpoint 提交与连接器状态命名空间都在
     * workflow 内部发生，那里拿不到 envelope，只能从执行快照取计划身份。
     */
    planId: z.string(),
    /**
     * 所属计划的媒体预算，入队时固化（ADR-0023 决策 2 + ADR-0014 语义）。媒体获取与重试
     * 读的是这一份，不是目标配置：一轮运行中途改策略不该影响这一轮。null 表示跟随全局默认。
     */
    mediaPolicy: sourceMediaPolicySchema.nullable(),
    revisionId: sourceRevisionIdSchema,
    /**
     * 当轮连接的投影（Proposal connection-login-lifecycle-v1）。`.optional()` 与
     * `sourceSnapshotSchema.connectionId` 同例：未保存配置的探测路径没有连接，连接器
     * 必须容忍缺省，不能假定它一定存在。
     */
    connection: sourceConnectionProjectionSchema.nullable().optional(),
    knowledgePolicy: sourceKnowledgePolicySchema.nullable().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
});
export type SourceExecutionSnapshot = z.infer<typeof sourceExecutionSnapshotSchema>;

export const connectorDescriptorSchema = z.object({
    id: z.string().trim().min(1),
    description: z.string().trim().min(1),
    capabilities: z.string().array(),
    configVersion: z.string().trim().min(1),
});
export type ConnectorDescriptor = z.infer<typeof connectorDescriptorSchema>;
