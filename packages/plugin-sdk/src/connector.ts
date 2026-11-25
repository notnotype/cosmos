/** Connector SPI：连接器接口、状态句柄、错误码、注册表与媒体能力声明。 */

import type { NormalizedIngestItem } from "./content.js";
import type {
    ConnectorDescriptor,
    SourceConnectionProjection,
    SourceExecutionSnapshot,
} from "./source-schemas.js";

/** 与 `@notnotype/nb-workflow` 的 `JsonValue` 结构一致，避免 plugin-sdk 依赖工作流运行时。 */
export type JsonValue = null | boolean | number | string | JsonValue[] | {
    [key: string]: JsonValue;
};

/**
 * Namespaced + versioned non-secret connector state (ADR-0017): cursor, ETag,
 * pagination token, rate state. Adapters may define their own state schema;
 * Cosmos owns the namespace, version, concurrency and recovery. Secret values
 * must never be written here (OPS-005/009).
 */
export interface ConnectorStateEntry {
    value: JsonValue;
    /** Monotonic CAS token; pass it back to `put` to avoid lost updates. */
    version: number;
}

/** 命名空间已固定、只剩键的连接器状态视图。 */
export interface ConnectorStateHandle {
    get(key: string): Promise<ConnectorStateEntry | null>;
    put(key: string, value: JsonValue, expectedVersion: number | null): Promise<{ version: number }>;
}

/**
 * 探测结论。适配器只回答「这条连接现在能不能用」，产品语义由宿主映射：
 * `active` = 可用，`expired` = 需要用户重新登录，`error` = 这次没得出结论
 * （浏览器桥不可用、连接没配 profile、调用失败等）。
 */
export interface ConnectorAuthorizationProbe {
    outcome: "active" | "expired" | "error";
    /** 探测到的账号标签（如昵称）；未知为 null 或省略。 */
    account?: string | null;
    /** 面向用户的失效/失败原因；正常时省略或为 null。 */
    reason?: string | null;
}

export interface IngestConnector {
    /**
     * Phase 1B runtime boundary for one business source kind.
     *
     * A connector validates a configured SourceInstance, reads its external
     * provider, and returns normalized items. It does not persist domain data.
     * Future SourceOperation entries can refine this boundary without making
     * the connector a database-facing object.
     */
    id: string;
    description: string;
    configVersion: string;
    capabilities: readonly string[];
    /**
     * 连接器收到的是这一轮运行固化的执行快照，但**只该读目标身份与配置**（id／kind／
     * connectorId／config）。快照里还有宿主字段（启用状态、媒体预算、最近运行），
     * 它们由宿主的其它环节消费，连接器依赖它们会在归属变化时静默失效（ADR-0023 决策 2）。
     */
    validate(source: SourceExecutionSnapshot): void;
    fetchItems(input: {
        source: SourceExecutionSnapshot;
        cursor: string | null;
        idempotencyKey?: string;
        signal?: AbortSignal;
        /**
         * 已按来源命名空间限定的非秘密状态句柄（ADR-0017/0018）。命名空间、版本与并发由宿主
         * 决定，连接器只看到 get/put；宿主没有接状态存储时（legacy 采集路径）为 undefined，
         * 连接器必须退化成无状态抓取，不能假定它一定存在。
         */
        state?: ConnectorStateHandle;
    }): Promise<{
        items: readonly NormalizedIngestItem[];
        nextCursor: string | null;
    }>;
    /**
     * 连接级登录探测（Proposal connection-login-lifecycle-v1 决定 2）：可选。它按**连接**
     * 而不是按来源调用——检查「这条登录态还能不能用」不需要来源。适配器不支持就不实现；
     * 宿主按 manifest 的 `auth.probeSupported` 声明决定要不要允许发起探测，不按
     * connectorId 硬编码。
     */
    probeAuthorization?(input: {
        connection: SourceConnectionProjection;
        signal?: AbortSignal;
    }): Promise<ConnectorAuthorizationProbe>;
}

export type ConnectorErrorCode =
    | "dependency_unavailable"
    | "authentication_required"
    | "timeout"
    | "rate_limited"
    | "malformed_payload"
    | "unsupported_version"
    | "invalid_configuration";

export class ConnectorExecutionError extends Error {
    constructor(
        readonly code: ConnectorErrorCode,
        message: string,
        readonly retryable = true,
        options?: { cause?: unknown },
    ) {
        super(message, options);
        this.name = "ConnectorExecutionError";
    }
}

export type ConnectorResolver = (
    source: SourceExecutionSnapshot,
) => IngestConnector;

/** 按 `connectorId` 解析连接器：连接登录探测是连接的事实，没有来源可依据。 */
export type ConnectionConnectorResolver = (
    connectorId: string,
) => IngestConnector;

/**
 * Runtime composition boundary for business-source collectors.
 *
 * API and Worker use the same registry. The registry key is a stable
 * business source kind; implementation details such as OpenCLI remain inside
 * the connector.
 */
export class ConnectorRegistry {
    private readonly connectors = new Map<string, IngestConnector>();

    constructor(connectors: readonly IngestConnector[] = []) {
        for (const connector of connectors) {
            this.register(connector);
        }
    }

    register(connector: IngestConnector): this {
        if (this.connectors.has(connector.id)) {
            throw new Error(`Duplicate connector id: ${connector.id}`);
        }
        this.connectors.set(connector.id, connector);
        return this;
    }

    resolve(source: SourceExecutionSnapshot): IngestConnector {
        const connector = this.connectors.get(source.connectorId);
        if (!connector) {
            throw new Error(`Unsupported source connector: ${source.connectorId}`);
        }
        return connector;
    }

    /**
     * 按 `connectorId` 解析（Proposal connection-login-lifecycle-v1 决定 2）：连接登录探测
     * 是**连接**的事实，没有来源可依据，所以它不能走 `resolve(source)`。
     */
    resolveByConnectorId(connectorId: string): IngestConnector {
        const connector = this.connectors.get(connectorId);
        if (!connector) {
            throw new Error(`Unsupported connector: ${connectorId}`);
        }
        return connector;
    }

    validate(source: SourceExecutionSnapshot): IngestConnector {
        const connector = this.resolve(source);
        connector.validate(source);
        return connector;
    }

    descriptors(): readonly ConnectorDescriptor[] {
        return [...this.connectors.values()].map((connector) => ({
            id: connector.id,
            description: connector.description,
            capabilities: [...connector.capabilities],
            configVersion: connector.configVersion,
        }));
    }
}

/**
 * 声明连接器支持宿主侧媒体下载（ADR-0005）。连接器只提取候选资产，实际下载与配额由宿主执行。
 */
export const mediaDownloadCapability = "media-download";
