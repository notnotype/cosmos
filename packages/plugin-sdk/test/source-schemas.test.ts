import { describe, expect, it } from "vitest";

import {
    aiHotSourceConfigSchema,
    bilibiliSearchSourceConfigSchema,
    bilibiliSourceConfigSchema,
    getSourceConfigurationSchema,
    knowledgePolicyLimits,
    knowledgePolicyTaskSchema,
    rssSourceConfigSchema,
    mediaPolicyCeilings,
    mediaRetryCeiling,
    sourceMediaPolicySchema,
    sourceKnowledgePolicySchema,
    sourceExecutionSnapshotSchema,
} from "../src/index.js";

/**
 * SPI 的 canonical 来源配置 schema、执行快照与连接投影（阶段 3a 从 api-views 拆出）。
 * 这些规则的唯一实现在 `@cosmos/plugin-sdk`；api-views 只做再导出。
 */
describe("plugin-sdk source schemas", () => {
    it("accepts only the supported Bilibili source modes", () => {
        expect(bilibiliSourceConfigSchema.parse({
            mode: "hot",
            limit: 5,
        })).toMatchObject({
            mode: "hot",
            limit: 5,
        });

        // `feed` 不再要求配置里有 profile：profile 归连接（Proposal
        // connection-login-lifecycle-v1 决定 1），本用例只守 mode 的取值域。
        expect(bilibiliSourceConfigSchema.parse({
            mode: "feed",
            limit: 5,
        })).toMatchObject({ mode: "feed" });

        expect(() => bilibiliSourceConfigSchema.parse({
            mode: "search",
        })).toThrow();

        expect(() => bilibiliSourceConfigSchema.parse({
            mode: "hot",
            command: ["bilibili", "hot"],
        })).toThrow();
    });

    it("rejects a Bilibili fetch config that omits the required mode enum", () => {
        expect(() => bilibiliSourceConfigSchema.parse({})).toThrow();
        expect(() => bilibiliSourceConfigSchema.parse({ mode: "" })).toThrow();
        expect(() => bilibiliSourceConfigSchema.parse({ limit: 5 })).toThrow();
    });

    it("restricts RSS feedUrl to http(s) URLs", () => {
        expect(rssSourceConfigSchema.parse({
            feedUrl: "https://example.test/feed.xml",
        })).toMatchObject({ feedUrl: "https://example.test/feed.xml" });
        expect(() => rssSourceConfigSchema.parse({
            feedUrl: "file:///etc/passwd",
        })).toThrow();
        expect(() => rssSourceConfigSchema.parse({
            feedUrl: "ftp://example.test/feed.xml",
        })).toThrow();
    });

    it("resolves canonical configuration schemas by source definition ref and operation", () => {
        expect(getSourceConfigurationSchema("source.rss@1")).toBe(rssSourceConfigSchema);
        expect(getSourceConfigurationSchema("source.bilibili@1")).toBe(bilibiliSourceConfigSchema);
        expect(getSourceConfigurationSchema("source.unknown@1")).toBeNull();
        // EXT-006：登记的 operation 用自己的 schema，没登记的 operation 回退定义级那份。
        expect(getSourceConfigurationSchema("source.bilibili@1", "search")).toBe(bilibiliSearchSourceConfigSchema);
        expect(getSourceConfigurationSchema("source.bilibili@1", "fetch")).toBe(bilibiliSourceConfigSchema);
        expect(getSourceConfigurationSchema("source.rss@1", "fetch")).toBe(rssSourceConfigSchema);
    });

    it("requires a query for the Bilibili search operation and rejects fetch fields", () => {
        expect(bilibiliSearchSourceConfigSchema.parse({ query: "  cosmos  ", limit: 5 })).toEqual({
            schemaVersion: 1,
            query: "cosmos",
            limit: 5,
        });
        expect(() => bilibiliSearchSourceConfigSchema.parse({ limit: 5 })).toThrow();
        expect(() => bilibiliSearchSourceConfigSchema.parse({ query: "" })).toThrow();
        expect(() => bilibiliSearchSourceConfigSchema.parse({ query: "cosmos", mode: "hot" })).toThrow();
    });

    it("keeps the media budget out of the source config", () => {
        // 媒体预算归采集计划（ADR-0023 决策 2）：目标配置里不再有 media 字段，
        // 来源端点写不进它，读取方是计划。RSS 的配置是 strict，多带 media 必须被拒。
        expect(rssSourceConfigSchema.parse({
            feedUrl: "https://example.test/feed.xml",
        })).toEqual({ feedUrl: "https://example.test/feed.xml" });
        expect(() => rssSourceConfigSchema.parse({
            feedUrl: "https://example.test/feed.xml",
            media: { images: "metadata_only" },
        })).toThrow();
        expect(sourceMediaPolicySchema.parse({
            images: "metadata_only",
            maxFileBytes: 2 * 1024 * 1024,
        })).toEqual({
            images: "metadata_only",
            maxFileBytes: 2 * 1024 * 1024,
        });
    });

    it("rejects media policy values above the global ceilings or outside the enum", () => {
        expect(() => sourceMediaPolicySchema.parse({
            maxFileBytes: mediaPolicyCeilings.maxFileBytes + 1,
        })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({
            maxRunBytes: mediaPolicyCeilings.maxRunBytes + 1,
        })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ maxFileBytes: 1024 })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ images: "keep" })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ downloadAudio: true })).toThrow();
        expect(mediaPolicyCeilings).toEqual({
            maxFileBytes: 10 * 1024 * 1024,
            maxRunBytes: 50 * 1024 * 1024,
        });
    });

    it("accepts the per-source retry and retention policy within its bounds", () => {
        expect(sourceMediaPolicySchema.parse({
            retry: { maxAttempts: 0 },
            retentionDays: 30,
        })).toEqual({ retry: { maxAttempts: 0 }, retentionDays: 30 });
        expect(sourceMediaPolicySchema.parse({ retry: {} })).toEqual({ retry: {} });
        expect(() => sourceMediaPolicySchema.parse({
            retry: { maxAttempts: mediaRetryCeiling + 1 },
        })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ retry: { maxAttempts: -1 } })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ retry: { backoffMs: 1 } })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ retentionDays: 3651 })).toThrow();
        expect(() => sourceMediaPolicySchema.parse({ retentionDays: -1 })).toThrow();
    });

    it("validates the public AI HOT configuration", () => {
        expect(aiHotSourceConfigSchema.parse({})).toMatchObject({
            schemaVersion: 1,
        });
        expect(() => aiHotSourceConfigSchema.parse({
            endpoint: "https://example.test",
        })).toThrow();
    });

    it("exposes a revision id in immutable source execution snapshots", () => {
        const snapshot = sourceExecutionSnapshotSchema.parse({
            id: "source-1",
            name: "RSS source",
            kind: "rss",
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
            connectorId: "rss",
            config: { feedUrl: "https://example.test/feed.xml" },
            enabled: false,
            planId: "plan:source-1",
            mediaPolicy: null,
            revisionId: "source-1:1",
            createdAt: "2026-08-24T00:00:00.000Z",
            updatedAt: "2026-08-24T00:00:00.000Z",
        });

        expect(snapshot.revisionId).toBe("source-1:1");
        // 计划身份进执行快照（ADR-0023 决策 2）：checkpoint 与连接器状态命名空间都在
        // workflow 内部解析，那里拿不到 envelope。
        expect(snapshot.planId).toBe("plan:source-1");
        // 媒体预算入队固化（ADR-0014 决策 4）：缺省是 null（跟随全局默认），不是可选。
        expect(snapshot.mediaPolicy).toBeNull();
    });

    it("freezes the connection projection into the execution snapshot", () => {
        const base = {
            id: "source-1",
            name: "Bilibili feed",
            kind: "bilibili",
            sourceDefinitionRef: "source.bilibili@1",
            operationId: "fetch",
            connectorId: "bilibili",
            config: { mode: "feed", limit: 20 },
            enabled: true,
            planId: "plan:source-1",
            mediaPolicy: null,
            revisionId: "source-1:1",
            createdAt: "2026-08-24T00:00:00.000Z",
            updatedAt: "2026-08-24T00:00:00.000Z",
        };
        const connection = {
            id: "connection-1",
            connectorId: "bilibili",
            configJson: '{"profile":"chrome-main"}',
        };

        expect(sourceExecutionSnapshotSchema.parse({ ...base, connection }).connection).toEqual(connection);
        // 未保存配置的探测路径没有连接：缺省与显式 null 都必须可解析。
        expect(sourceExecutionSnapshotSchema.parse({ ...base }).connection).toBeUndefined();
        expect(sourceExecutionSnapshotSchema.parse({ ...base, connection: null }).connection).toBeNull();
        expect(() => sourceExecutionSnapshotSchema.parse({
            ...base,
            connection: { ...connection, status: "active" },
        })).toThrow();
    });

    it("no longer accepts the OpenCLI profile inside the Bilibili source config", () => {
        expect(bilibiliSourceConfigSchema.parse({ mode: "feed", limit: 5 })).toMatchObject({
            mode: "feed",
            limit: 5,
        });
        expect(() => bilibiliSourceConfigSchema.parse({ mode: "feed", profile: "chrome-main" })).toThrow();
    });

    it("validates sourceKnowledgePolicySchema defaults and bounds", () => {
        expect(sourceKnowledgePolicySchema.parse({ enabled: true })).toEqual({
            enabled: true,
            task: "story.summarize",
            maxStoriesPerRun: knowledgePolicyLimits.defaultMaxStoriesPerRun,
            includeRevised: false,
        });
        expect(knowledgePolicyTaskSchema.options).toEqual([
            "story.summarize",
            "story.extract-relations",
            "story.review-content-quality",
        ]);
        expect(sourceKnowledgePolicySchema.parse({
            enabled: true,
            task: "story.extract-relations",
            maxStoriesPerRun: "20",
            includeRevised: true,
        })).toEqual({
            enabled: true,
            task: "story.extract-relations",
            maxStoriesPerRun: 20,
            includeRevised: true,
        });
        expect(() => sourceKnowledgePolicySchema.parse({ enabled: true, maxStoriesPerRun: 0 })).toThrow();
        expect(() => sourceKnowledgePolicySchema.parse({ enabled: true, maxStoriesPerRun: 21 })).toThrow();
        expect(() => sourceKnowledgePolicySchema.parse({ enabled: true, task: "story.unknown" })).toThrow();
        expect(() => sourceKnowledgePolicySchema.parse({ enabled: true, extra: true })).toThrow();
    });

    it("allows optional nullable knowledgePolicy on sourceExecutionSnapshotSchema", () => {
        const base = {
            id: "source-1",
            name: "RSS",
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
            connectorId: "rss",
            kind: "rss",
            config: { feedUrl: "https://example.com/feed.xml" },
            enabled: true,
            planId: "plan-1",
            mediaPolicy: null,
            revisionId: "source-1:1",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
        };
        expect(sourceExecutionSnapshotSchema.parse(base).knowledgePolicy).toBeUndefined();
        expect(sourceExecutionSnapshotSchema.parse({ ...base, knowledgePolicy: null }).knowledgePolicy).toBeNull();
        expect(sourceExecutionSnapshotSchema.parse({
            ...base,
            knowledgePolicy: { enabled: true },
        }).knowledgePolicy).toEqual({
            enabled: true,
            task: "story.summarize",
            maxStoriesPerRun: 3,
            includeRevised: false,
        });
    });

});
