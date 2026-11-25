import { describe, expect, it } from "vitest";

import {
    connectionProbeJobPayloadSchema,
    connectionProbeJobSnapshotSchema,
    connectionProbeResultSchema,
    createSourceCommandSchema,
    jobKindSchema,
    jobSnapshotSchema,
    publisherSchema,
    sourceConfigProbeCommandSchema,
    sourceConfigProbeJobPayloadSchema,
    sourceConfigProbeJobSnapshotSchema,
    sourceConfigProbeResultSchema,
    sourceDefinitionManifestSchema,
    sourceDefinitionPageSchema,
    sourceProbeResultSchema,
    temporalValueSchema,
    updateSourceCommandSchema,
} from "../src/index.js";

describe("source and job contracts", () => {

    /**
     * 浏览器用例 `collection-plan-connectors.spec.ts:128` 断的是「必填枚举留空 → 保存被拒」，
     * 但上层只覆盖了非法取值（`mode:"search"`）与未知键，没覆盖「必填字段缺失」。缺了这条，
     * 把 `mode` 放宽成可选（例如 `.default("hot")`）不会被任何断言拦住。
     */

    it("requires a versioned source definition while keeping connector validation separate", () => {
        expect(createSourceCommandSchema.parse({
            name: "Bilibili hot",
            sourceDefinitionRef: "source.bilibili@1",
            operationId: "fetch",
            config: {
                mode: "hot",
                limit: 10,
            },
        }).sourceDefinitionRef).toBe("source.bilibili@1");
    });

    it("requires a versioned source definition and saves new sources disabled", () => {
        const command = createSourceCommandSchema.parse({
            name: "RSS source",
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
            config: { feedUrl: "https://example.test/feed.xml" },
        });

        expect(command).toMatchObject({
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
        });
        expect(command).not.toHaveProperty("enabled");
        expect(() => createSourceCommandSchema.parse({
            ...command,
            enabled: true,
        })).toThrow();
    });

    it("requires a revision guard for complete source replacement", () => {
        expect(updateSourceCommandSchema.parse({
            baseRevisionId: "source-1:2",
            name: "Renamed RSS",
            config: { feedUrl: "https://example.test/new-feed.xml" },
        })).toMatchObject({
            baseRevisionId: "source-1:2",
            config: { feedUrl: "https://example.test/new-feed.xml" },
        });
        expect(() => updateSourceCommandSchema.parse({
            enabled: true,
        })).toThrow();
    });

    /**
     * 连接投影随入队冻结（Proposal connection-login-lifecycle-v1 决定 1；AUT-016 明确
     * 写「排队后修改 Connection 配置不会改变已创建 Run 的输入」）。只冻身份与非秘密
     * 配置，`status`/`lastError` 这类活诊断不得进入——它们冻下来之后只会误导。
     */

    /**
     * profile 归连接之后，来源配置里再出现它就是错的：迁移必须把它搬走，而不是让
     * 一份配置同时有两个所有者（ADR-0017 决策 1 由此被本片部分取代）。
     */

    it("validates probe results and job snapshots", () => {
        expect(sourceProbeResultSchema.parse({
            sourceId: "source-1",
            connectorId: "bilibili",
            itemCount: 3,
            nextCursorAvailable: false,
            checkedAt: "2026-08-08T00:00:00.000Z",
        }).itemCount).toBe(3);

        expect(jobSnapshotSchema.parse({
            id: "job-1",
            kind: "source-probe",
            sourceId: "source-1",
            runId: null,
            status: "queued",
            attempts: 0,
            maxAttempts: 3,
            errorCode: null,
            error: null,
            createdAt: "2026-08-08T00:00:00.000Z",
            updatedAt: "2026-08-08T00:00:00.000Z",
            result: null,
        }).kind).toBe("source-probe");
    });

});

describe("source config probe contracts", () => {
    const probeCommand = {
        sourceDefinitionRef: "source.rss@1",
        operationId: "fetch",
        config: { feedUrl: "https://example.test/feed.xml" },
    } as const;

    it("parses a config probe command and rejects unknown fields", () => {
        expect(sourceConfigProbeCommandSchema.parse(probeCommand)).toEqual(probeCommand);
        expect(() => sourceConfigProbeCommandSchema.parse({
            ...probeCommand,
            sourceId: "source-1",
        })).toThrow();
        expect(() => sourceConfigProbeCommandSchema.parse({
            ...probeCommand,
            sourceDefinitionRef: "source.rss@latest",
        })).toThrow();
    });

    it("parses the job payload wrapper strictly", () => {
        expect(sourceConfigProbeJobPayloadSchema.parse({ configProbe: probeCommand })).toMatchObject({
            configProbe: probeCommand,
        });
        expect(() => sourceConfigProbeJobPayloadSchema.parse({ sourceId: "source-1" })).toThrow();
    });

    it("caps probe results at three sample titles of 200 characters", () => {
        const base = {
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
            connectorId: "rss",
            itemCount: 2,
            nextCursorAvailable: false,
            checkedAt: "2026-08-24T00:00:00.000Z",
            durationMs: 120,
        };
        expect(sourceConfigProbeResultSchema.parse({
            ...base,
            sampleTitles: ["First", "Second"],
        })).toMatchObject({ sampleTitles: ["First", "Second"] });

        expect(() => sourceConfigProbeResultSchema.parse({
            ...base,
            sampleTitles: ["1", "2", "3", "4"],
        })).toThrow();
        expect(() => sourceConfigProbeResultSchema.parse({
            ...base,
            sampleTitles: ["x".repeat(201)],
        })).toThrow();
    });

    it("pins the config probe job snapshot kind and result shape", () => {
        const job = {
            id: "job-1",
            kind: "source-config-probe",
            sourceId: null,
            runId: null,
            status: "queued",
            attempts: 0,
            maxAttempts: 3,
            errorCode: null,
            error: null,
            createdAt: "2026-08-24T00:00:00.000Z",
            updatedAt: "2026-08-24T00:00:00.000Z",
            result: null,
        };
        expect(sourceConfigProbeJobSnapshotSchema.parse(job)).toMatchObject({ kind: "source-config-probe" });
        expect(() => sourceConfigProbeJobSnapshotSchema.parse({ ...job, kind: "source-probe" })).toThrow();
        expect(() => sourceConfigProbeJobSnapshotSchema.parse({
            ...job,
            status: "succeeded",
            result: { itemCount: 1 },
        })).toThrow();
        expect(jobSnapshotSchema.parse(job)).toMatchObject({ kind: "source-config-probe" });
    });
});

describe("source definition catalog contracts", () => {
    const rssManifest = {
        id: "rss",
        version: 1,
        ref: "source.rss@1",
        provider: "cosmos",
        connectorId: "rss",
        displayName: "RSS",
        description: "Fetch one RSS or Atom feed page.",
        manifestHash: { algorithm: "builtin", value: "builtin:source.rss@1" },
        status: "enabled",
        operationIds: ["fetch"],
        capabilities: ["source:read", "cursor"],
        configurationSchema: {
            id: "source.rss.config@1",
            version: 1,
            hash: { algorithm: "builtin", value: "source.rss.config@1" },
            schema: {
                type: "object",
                properties: { feedUrl: { type: "string", format: "uri" } },
                required: ["feedUrl"],
            },
        },
        auth: { kind: "none", label: null, secretRefRequired: false, probeSupported: false },
        operations: [{
            operationId: "fetch",
            inputSchema: { id: "source.rss.fetch.input@1", version: 1, hash: { algorithm: "builtin", value: "i" } },
            outputSchema: { id: "source.rss.fetch.output@1", version: 1, hash: { algorithm: "builtin", value: "o" } },
            configurationSchema: null,
            externalKey: "url",
            discoveryContext: "",
            media: "download",
            stateStoreNamespace: "{id}",
        }],
    } as const;

    it("parses a source definition manifest with a descriptive configuration schema", () => {
        const manifest = sourceDefinitionManifestSchema.parse(rssManifest);
        expect(manifest).toMatchObject({
            ref: "source.rss@1",
            connectorId: "rss",
            status: "enabled",
        });
        expect(manifest.configurationSchema.schema).toMatchObject({ type: "object" });
    });

    /**
     * EXT-006：operation 可以覆盖配置 schema（null = 沿用定义级），也可以声明自己没有
     * 状态要保存。两者都是 Web「按声明渲染」和宿主解析状态命名空间的输入。
     */
    it("carries a per-operation configuration schema that may fall back to the definition", () => {
        const manifest = sourceDefinitionManifestSchema.parse({
            ...rssManifest,
            operationIds: ["fetch", "search"],
            operations: [
                rssManifest.operations[0],
                {
                    ...rssManifest.operations[0],
                    operationId: "search",
                    configurationSchema: {
                        id: "source.rss.search.config@1",
                        version: 1,
                        hash: { algorithm: "builtin", value: "source.rss.search.config@1" },
                    },
                    discoveryContext: "search",
                    stateStoreNamespace: null,
                },
            ],
        });

        expect(manifest.operations[0]?.configurationSchema).toBeNull();
        expect(manifest.operations[1]?.configurationSchema?.id).toBe("source.rss.search.config@1");
        expect(manifest.operations[1]?.stateStoreNamespace).toBeNull();
    });

    it("rejects manifests with an unversioned ref or unknown fields", () => {
        expect(() => sourceDefinitionManifestSchema.parse({
            ...rssManifest,
            ref: "source.rss@latest",
        })).toThrow();
        expect(() => sourceDefinitionManifestSchema.parse({
            ...rssManifest,
            scheduleIntervalMs: 1_800_000,
        })).toThrow();
    });

    it("parses the catalog page envelope with items and snapshot metadata", () => {
        const page = sourceDefinitionPageSchema.parse({
            items: [rssManifest],
            nextCursor: null,
            snapshotAt: "2026-09-02T00:00:00.000Z",
        });
        expect(page.items).toHaveLength(1);
        expect(page.snapshotAt).toBe("2026-09-02T00:00:00.000Z");
        expect(() => sourceDefinitionPageSchema.parse({
            items: [rssManifest],
        })).toThrow();
    });

    /**
     * 连接登录探测（Proposal connection-login-lifecycle-v1 决定 2）：探测能不能发起由
     * manifest 的 `auth.probeSupported` 声明，Job 载荷只带连接标识，结果带三种结论。
     */
    it("declares whether an adapter supports login probing", () => {
        expect(sourceDefinitionManifestSchema.parse(rssManifest).auth.probeSupported).toBe(false);
        expect(() => sourceDefinitionManifestSchema.parse({
            ...rssManifest,
            auth: { kind: "none", label: null, secretRefRequired: false },
        })).toThrow();
    });

    it("round-trips a connection probe job payload and snapshot", () => {
        expect(connectionProbeJobPayloadSchema.parse({ connectionId: "connection-1" }))
            .toEqual({ connectionId: "connection-1" });
        expect(() => connectionProbeJobPayloadSchema.parse({ connectionId: "" })).toThrow();
        expect(() => connectionProbeJobPayloadSchema.parse({
            connectionId: "connection-1",
            sourceId: "source-1",
        })).toThrow();

        const job = connectionProbeJobSnapshotSchema.parse({
            id: "job-1",
            kind: "connection-probe",
            sourceId: null,
            runId: null,
            status: "succeeded",
            attempts: 1,
            maxAttempts: 3,
            errorCode: null,
            error: null,
            createdAt: "2026-09-23T00:00:00.000Z",
            updatedAt: "2026-09-23T00:00:00.000Z",
            result: {
                connectionId: "connection-1",
                outcome: "expired",
                account: null,
                reason: "需要重新登录 Bilibili（浏览器里的登录态已失效）。",
                checkedAt: "2026-09-23T00:00:00.000Z",
            },
        });
        expect(job.result?.outcome).toBe("expired");
        expect(jobKindSchema.parse("connection-probe")).toBe("connection-probe");
        expect(() => connectionProbeJobSnapshotSchema.parse({ ...job, kind: "source-probe" })).toThrow();
        expect(() => connectionProbeResultSchema.parse({
            connectionId: "connection-1",
            outcome: "unknown",
            account: null,
            reason: null,
            checkedAt: "2026-09-23T00:00:00.000Z",
        })).toThrow();
    });
});

describe("source wire schemas", () => {
    it("accepts author records without a platform id and normalizes blanks to null", () => {
        expect(publisherSchema.parse({
            platformId: "  ",
            name: "RSS author",
            handle: "",
            profileUrl: null,
            kind: "unknown",
        })).toMatchObject({
            platformId: null,
            name: "RSS author",
            handle: null,
            kind: "unknown",
        });
    });

    it("requires a temporal value to retain exact or fallback evidence", () => {
        expect(() => temporalValueSchema.parse({
            exact: null,
            exactPrecision: null,
            fallback: null,
        })).toThrow();
    });
});
