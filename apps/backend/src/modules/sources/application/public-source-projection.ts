import { z } from "zod";
import { getSourceConfigurationSchema, type SourceSnapshot } from "@cosmos/api-views";

/**
 * 公开投影只带该 operation 声明的用户可填字段：白名单来自 canonical 配置 schema 的键
 * （EXT-006 的「API 按声明展示配置」），读不到 schema 时退回旧的 `feedUrl` 白名单。
 */
function projectSourceConfig(source: SourceSnapshot): Record<string, unknown> {
    const schema = getSourceConfigurationSchema(source.sourceDefinitionRef, source.operationId);
    const config: Record<string, unknown> = {};
    if (!(schema instanceof z.ZodObject)) {
        if (typeof source.config.feedUrl === "string") {
            config.feedUrl = source.config.feedUrl;
        }
        return config;
    }
    for (const key of Object.keys(schema.shape)) {
        const value = source.config[key];
        if (value !== undefined) {
            config[key] = value;
        }
    }
    return config;
}

export function toPublicSource(source: SourceSnapshot) {
    return {
        id: source.id,
        name: source.name,
        sourceDefinitionRef: source.sourceDefinitionRef,
        operationId: source.operationId,
        connectorId: source.connectorId,
        kind: source.kind,
        config: projectSourceConfig(source),
        enabled: source.enabled,
        mediaPolicy: source.mediaPolicy,
        knowledgePolicy: source.knowledgePolicy ?? null,
        revisionId: source.revisionId,
        createdAt: source.createdAt,
        updatedAt: source.updatedAt,
        lastRunAt: source.lastRunAt,
        lastError: source.lastError,
        planId: source.planId,
        planRevisionId: source.planRevisionId,
        connectionId: source.connectionId ?? null,
        scheduleIntervalMs: source.scheduleIntervalMs ?? null,
    };
}
