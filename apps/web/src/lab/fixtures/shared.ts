import type { ConnectionInstance, SourceConfigProbeResult, SourceDefinitionManifest, StorySubtype } from "@cosmos/api-views";
import type {LabProps} from "../types";

export const fixtureTimestamp = "2026-01-01T00:00:00.000Z";

/** 合成连接：表单的连接选择与计划列表的按连接分组都用它。 */
export const labConnections: readonly ConnectionInstance[] = [{
    id: "connection-fixture",
    name: "Cosmos 主账号",
    connectorId: "fixture-rss",
    account: "fixture@example.test",
    scopeJson: null,
    configJson: null,
    status: "active",
    secretRef: null,
    lastError: null,
    lastCheckedAt: null,
    modelId: null,
    version: 1,
    createdAt: fixtureTimestamp,
    updatedAt: fixtureTimestamp,
}];

/** 与 domain 注册表同构的合成目录；实验室不发任何 Product API 请求。 */
export const labStorySubtypeOptions: readonly StorySubtype[] = [
    {
        id: "media.comic",
        kind: "media",
        version: 1,
        label: "漫画",
        description: "同一部漫画作品。",
        status: "active",
        identityPolicy: "same-work-v1",
        owner: "core",
    },
    {
        id: "media.anime",
        kind: "media",
        version: 1,
        label: "动画",
        description: "同一部动画作品。",
        status: "active",
        identityPolicy: "same-work-v1",
        owner: "core",
    },
    {
        id: "media.video",
        kind: "media",
        version: 1,
        label: "视频",
        description: "同一段视频或影像作品。",
        status: "active",
        identityPolicy: "same-work-v1",
        owner: "core",
    },
];

export function textProp(props: LabProps, name: string, fallback: string): string {
    const value = props[name];
    return typeof value === "string" ? value : fallback;
}

export function optionProp<T extends string>(props: LabProps, name: string, fallback: T, options: readonly T[]): T {
    const value = props[name];
    return typeof value === "string" && options.includes(value as T) ? value as T : fallback;
}

export function booleanProp(props: LabProps, name: string, fallback = false): boolean {
    const value = props[name];
    return typeof value === "boolean" ? value : fallback;
}

/** 合成 manifest：与产品 `source.rss@1` 的 configurationSchema 同构，但无任何网络请求。 */
export const labSourceDefinitionManifest: SourceDefinitionManifest = {
    id: "rss",
    version: 1,
    ref: "source.rss@1",
    provider: "cosmos",
    connectorId: "rss",
    displayName: "RSS",
    description: "Fetch one RSS or Atom feed page.",
    manifestHash: {algorithm: "builtin", value: "builtin:source.rss@1"},
    status: "enabled",
    operationIds: ["fetch"],
    capabilities: ["source:read", "cursor"],
    configurationSchema: {
        id: "source.rss.config@1",
        version: 1,
        hash: {algorithm: "builtin", value: "source.rss.config@1"},
        schema: {
            type: "object",
            properties: {
                feedUrl: {type: "string", format: "uri"},
            },
            required: ["feedUrl"],
            additionalProperties: false,
        },
    },
    auth: {kind: "none", label: null, secretRefRequired: false, probeSupported: false},
    operations: [{
        operationId: "fetch",
        inputSchema: {id: "source.rss.fetch.input@1", version: 1, hash: {algorithm: "builtin", value: "source.rss.fetch.input@1"}},
        outputSchema: {id: "source.rss.fetch.output@1", version: 1, hash: {algorithm: "builtin", value: "source.rss.fetch.output@1"}},
        configurationSchema: null,
        externalKey: "url",
        discoveryContext: "",
        media: "download",
        stateStoreNamespace: "{id}",
    }],
};

/**
 * 合成 Bilibili 定义：`mode` 只有 `enum` 没有 `type`，是表单必须处理的那种属性；
 * 认证是 external（OpenCLI 登录态），用来覆盖「认证提示」分支。第二个 operation
 * 自带配置 schema（EXT-006），用来覆盖「操作选择器 + 按操作渲染字段」分支。
 */
export const labBilibiliDefinitionManifest: SourceDefinitionManifest = {
    id: "bilibili",
    version: 1,
    ref: "source.bilibili@1",
    provider: "cosmos",
    connectorId: "bilibili",
    displayName: "Bilibili",
    description: "Read Bilibili data through a trusted OpenCLI profile.",
    manifestHash: {algorithm: "builtin", value: "builtin:source.bilibili@1"},
    status: "enabled",
    operationIds: ["fetch", "search"],
    capabilities: ["source:read", "cursor", "external:opencli"],
    configurationSchema: {
        id: "source.bilibili.config@1",
        version: 1,
        hash: {algorithm: "builtin", value: "source.bilibili.config@1"},
        schema: {
            type: "object",
            properties: {
                mode: {enum: ["hot", "feed"]},
                limit: {type: "integer", minimum: 1, maximum: 100},
            },
            required: ["mode"],
            additionalProperties: false,
        },
    },
    auth: {kind: "external", label: "OpenCLI 浏览器登录态", secretRefRequired: false, probeSupported: true},
    operations: [
        {
            operationId: "fetch",
            inputSchema: {id: "source.bilibili.fetch.input@1", version: 1, hash: {algorithm: "builtin", value: "source.bilibili.fetch.input@1"}},
            outputSchema: {id: "source.bilibili.fetch.output@1", version: 1, hash: {algorithm: "builtin", value: "source.bilibili.fetch.output@1"}},
            configurationSchema: null,
            externalKey: "url",
            discoveryContext: "",
            media: "metadata_only",
            stateStoreNamespace: "{id}",
        },
        {
            operationId: "search",
            inputSchema: {id: "source.bilibili.search.input@1", version: 1, hash: {algorithm: "builtin", value: "source.bilibili.search.input@1"}},
            outputSchema: {id: "source.bilibili.search.output@1", version: 1, hash: {algorithm: "builtin", value: "source.bilibili.search.output@1"}},
            configurationSchema: {
                id: "source.bilibili.search.config@1",
                version: 1,
                hash: {algorithm: "builtin", value: "source.bilibili.search.config@1"},
                schema: {
                    type: "object",
                    properties: {
                        query: {type: "string"},
                        limit: {type: "integer", minimum: 1, maximum: 100},
                    },
                    required: ["query"],
                    additionalProperties: false,
                },
            },
            externalKey: "url",
            discoveryContext: "search",
            media: "metadata_only",
            stateStoreNamespace: null,
        },
    ],
};

export const labProbeResult: SourceConfigProbeResult = {
    sourceDefinitionRef: "source.rss@1",
    operationId: "fetch",
    connectorId: "rss",
    itemCount: 3,
    nextCursorAvailable: false,
    sampleTitles: ["Cosmos scaffold is ready", "Second fixture item", "第三条样例标题"],
    checkedAt: fixtureTimestamp,
    durationMs: 140,
};

