import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
    actionDefinitionSchema,
    actionDescriptorSchema,
    actionErrorCodeSchema,
    actionExecutionSchema,
    actionKindSchema,
    actionManifestSchema,
    actionRefSchema,
    assetSnapshotSchema,
    blobRefSchema,
    executionPlacementSchema,
    jobKindSchema,
    knowledgeEnqueuePostIngestInputSchema,
    knowledgeEnqueuePostIngestOutputSchema,
    libraryIngestOutputSchema,
    mediaRetryFetchInputSchema,
    mediaRetryOutcomeSchema,
    normalizedAssetInputSchema,
    parseActionRef,
    retryPolicySchema,
    sourceExecutionSnapshotSchema,
    sourceFetchOutputSchema,
    sourceSnapshotSchema,
} from "../src/index.js";

describe("Action contracts", () => {
    it("requires a canonical namespace.operation@positive-integer ref", () => {
        for (const ref of [
            "source.fetch@1",
            "library.ingest@1",
            "connector.imap.poll@7",
            "agent.run@12",
        ]) {
            expect(actionRefSchema.parse(ref)).toBe(ref);
        }

        for (const ref of [
            "source.fetch",
            "source.fetch@v1",
            "source.fetch@0",
            "source.fetch@01",
            "Source.fetch@1",
            "source..fetch@1",
            "source.fetch@1 ",
            "source.fetch@9007199254740992",
        ]) {
            expect(() => actionRefSchema.parse(ref)).toThrow();
        }
    });

    it("parses the version embedded in the ref", () => {
        expect(parseActionRef("connector.imap.poll@7")).toEqual({
            baseRef: "connector.imap.poll",
            version: 7,
        });
    });

    it("exposes the fixed kinds and execution placements", () => {
        expect(actionKindSchema.options).toEqual([
            "connector",
            "transform",
            "library",
            "query",
            "control",
            "script",
            "agent",
            "artifact",
            "render",
            "delivery",
        ]);
        expect(executionPlacementSchema.options).toEqual([
            "host",
            "trusted_worker",
            "remote_worker",
        ]);
    });

    it("keeps executable Zod schemas out of the serializable descriptor", () => {
        const definition = actionDefinitionSchema.parse({
            ref: "source.fetch@1",
            kind: "connector",
            description: "Fetch a configured source.",
            capabilities: ["source:read"],
            executionPlacement: "trusted_worker",
            inputSchema: z.object({ cursor: z.string().nullable() }),
            outputSchema: z.object({ items: z.array(z.unknown()) }),
            execution: {
                idempotent: true,
                supportsCancellation: true,
                timeoutMs: 30_000,
                retryPolicy: {
                    maxAttempts: 3,
                    backoffMs: 1_000,
                    retryableErrors: ["timeout", "rate_limited"],
                },
            },
        });

        const descriptor = actionDescriptorSchema.parse({
            ref: definition.ref,
            version: 1,
            kind: definition.kind,
            description: definition.description,
            capabilities: definition.capabilities,
            executionPlacement: definition.executionPlacement,
            idempotent: definition.execution.idempotent,
            supportsCancellation: definition.execution.supportsCancellation,
            timeoutMs: definition.execution.timeoutMs,
            retryPolicy: definition.execution.retryPolicy,
        });

        expect(descriptor).not.toHaveProperty("inputSchema");
        expect(descriptor).not.toHaveProperty("outputSchema");
        expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
        expect(() => actionDescriptorSchema.parse({ ...descriptor, version: 2 })).toThrow();
    });

    it("validates execution and retry policy constraints", () => {
        expect(retryPolicySchema.parse({
            maxAttempts: 3,
            backoffMs: 1_000,
            retryableErrors: ["timeout"],
        })).toEqual({
            maxAttempts: 3,
            backoffMs: 1_000,
            retryableErrors: ["timeout"],
        });
        expect(actionExecutionSchema.parse({
            idempotent: false,
            supportsCancellation: false,
            timeoutMs: null,
            retryPolicy: null,
        }).idempotent).toBe(false);
        expect(() => retryPolicySchema.parse({ maxAttempts: 0, backoffMs: 0 })).toThrow();
        expect(() => actionExecutionSchema.parse({
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: 0,
            retryPolicy: null,
        })).toThrow();
    });

    it("contains registry and legacy job error kinds without changing product run status", () => {
        expect(actionErrorCodeSchema.options).toContain("invalid_action_ref");
        expect(actionErrorCodeSchema.options).toContain("unknown_action");
        expect(actionErrorCodeSchema.options).toContain("invalid_input");
        expect(actionErrorCodeSchema.options).toContain("malformed_payload");
        expect(actionErrorCodeSchema.options).toContain("internal_error");
        expect(jobKindSchema.parse("workflow-activity")).toBe("workflow-activity");
        expect(() => jobKindSchema.parse("unknown-job-kind")).toThrow();
    });

    it("separates immutable source execution data from mutable diagnostics", () => {
        const executionSnapshot = sourceExecutionSnapshotSchema.parse({
            id: "source-1",
            name: "Fixture source",
            sourceDefinitionRef: "source.fixture-rss@1",
            operationId: "fetch",
            connectorId: "fixture-rss",
            kind: "fixture-rss",
            config: { fixturePath: "fixtures/feed.xml" },
            enabled: true,
            planId: "plan:source-1",
            mediaPolicy: { images: "metadata_only" },
            revisionId: "source-1:1",
            createdAt: "2026-08-15T00:00:00.000Z",
            updatedAt: "2026-08-15T00:00:00.000Z",
        });

        expect(executionSnapshot).not.toHaveProperty("lastRunAt");
        expect(executionSnapshot).not.toHaveProperty("lastError");
        // 执行快照带计划身份（ADR-0023 决策 2）：checkpoint 提交与连接器状态命名空间都在
        // workflow 内部解析，那里拿不到 envelope。产品读投影多出的是 CAS 凭据与计划自有字段。
        expect(executionSnapshot.planId).toBe("plan:source-1");
        expect(executionSnapshot).not.toHaveProperty("planRevisionId");
        expect(executionSnapshot).not.toHaveProperty("connectionId");
        expect(executionSnapshot).not.toHaveProperty("scheduleIntervalMs");
        // 媒体预算入队固化（ADR-0014 决策 4）：一轮运行中途改计划不影响这一轮。
        expect(executionSnapshot.mediaPolicy).toEqual({ images: "metadata_only" });
        expect(sourceSnapshotSchema.parse({
            ...executionSnapshot,
            lastRunAt: null,
            lastError: null,
            planRevisionId: "plan:source-1:1",
            connectionId: null,
            scheduleIntervalMs: null,
        })).toMatchObject({ id: "source-1", lastRunAt: null, planId: "plan:source-1" });
    });

    it("keeps normalized assets and manifests JSON serializable", () => {
        const blobRef = blobRefSchema.parse({
            key: "blobs/sha256/item-1",
            hash: "sha256:item-1",
            byteSize: 12,
            mediaType: "image/png",
        });
        const asset = normalizedAssetInputSchema.parse({
            kind: "thumbnail",
            sourceUrl: "https://example.test/image.png",
            status: "saved",
            mimeType: "image/png",
            byteSize: 12,
            blobRef,
        });
        expect(JSON.parse(JSON.stringify(asset))).toEqual(asset);
        expect(() => normalizedAssetInputSchema.parse({
            ...asset,
            content: new Uint8Array([1, 2, 3]),
        })).toThrow();
        expect(() => blobRefSchema.parse({
            ...blobRef,
            extra: "not allowed",
        })).toThrow();
        expect(actionManifestSchema.parse({
            ref: "source.fetch@1",
            version: 1,
            kind: "connector",
            description: "Fetch a source.",
            capabilities: ["source:read"],
            executionPlacement: "trusted_worker",
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: 30_000,
            retryPolicy: null,
        })).not.toHaveProperty("inputSchema");
    });
});

describe("asset errorMessage contract (ADR-0005)", () => {
    it("accepts a degraded asset with a bounded errorMessage", () => {
        const asset = normalizedAssetInputSchema.parse({
            kind: "image",
            sourceUrl: "https://example.test/a.png",
            status: "skipped",
            mimeType: null,
            byteSize: null,
            blobRef: null,
            errorMessage: "图片超过单文件大小上限（10MB）",
        });
        expect(asset.errorMessage).toBe("图片超过单文件大小上限（10MB）");
    });

    it("keeps errorMessage optional for saved assets", () => {
        const saved = normalizedAssetInputSchema.parse({
            kind: "image",
            sourceUrl: "https://example.test/a.png",
            status: "saved",
            mimeType: "image/png",
            byteSize: 12,
            blobRef: {
                key: "sha256/ab/123",
                hash: "sha256:123",
                byteSize: 12,
                mediaType: "image/png",
            },
        });
        expect(saved.errorMessage).toBeUndefined();
    });

    it("surfaces errorMessage on the public asset snapshot", () => {
        const snapshot = assetSnapshotSchema.parse({
            id: "asset-1",
            kind: "image",
            status: "failed",
            sourceUrl: "https://example.test/a.png",
            storageKey: null,
            mimeType: null,
            byteSize: null,
            errorMessage: "图片下载超时",
        });
        expect(snapshot.errorMessage).toBe("图片下载超时");
        expect(assetSnapshotSchema.parse({
            id: "asset-2",
            kind: "image",
            status: "saved",
            sourceUrl: "https://example.test/a.png",
            storageKey: "sha256/ab/123",
            mimeType: "image/png",
            byteSize: 12,
        }).errorMessage).toBeUndefined();
    });
});

describe("media retry contracts (ADR-0015)", () => {
    it("carries the machine-readable errorCode and attempt count on asset rows", () => {
        const asset = normalizedAssetInputSchema.parse({
            kind: "image",
            sourceUrl: "https://example.test/a.png",
            status: "skipped",
            mimeType: null,
            byteSize: null,
            blobRef: null,
            errorMessage: "单次运行媒体预算已用尽",
            errorCode: "budget_run",
            attemptCount: 1,
        });
        expect(asset.errorCode).toBe("budget_run");
        expect(asset.attemptCount).toBe(1);
        expect(() => normalizedAssetInputSchema.parse({
            kind: "image",
            sourceUrl: "https://example.test/a.png",
            status: "failed",
            mimeType: null,
            byteSize: null,
            errorCode: "made_up_reason",
        })).toThrow();
    });

    it("exposes errorCode and attemptCount on the public asset snapshot", () => {
        const snapshot = assetSnapshotSchema.parse({
            id: "asset-1",
            kind: "image",
            status: "metadata_only",
            sourceUrl: "https://example.test/a.png",
            storageKey: null,
            mimeType: "image/png",
            byteSize: null,
            errorMessage: "已按保留期清理（保留 30 天）",
            errorCode: "retention_expired",
            attemptCount: 2,
        });
        expect(snapshot).toMatchObject({
            errorCode: "retention_expired",
            attemptCount: 2,
        });
    });

    it("requires a BlobRef for saved retry outcomes and an errorCode otherwise", () => {
        const base = {
            assetId: "asset-1",
            attemptCount: 1,
            mimeType: null,
            blobRef: null,
            errorCode: null,
            errorMessage: null,
        };
        expect(() => mediaRetryOutcomeSchema.parse({ ...base, status: "saved" })).toThrow();
        expect(() => mediaRetryOutcomeSchema.parse({ ...base, status: "failed" })).toThrow();
        expect(mediaRetryOutcomeSchema.parse({
            ...base,
            status: "failed",
            errorCode: "network",
            errorMessage: "图片下载失败",
        })).toMatchObject({ status: "failed", errorCode: "network" });
        expect(mediaRetryOutcomeSchema.parse({
            ...base,
            status: "saved",
            mimeType: "image/png",
            blobRef: {
                key: "sha256/ab/123",
                hash: "sha256:123",
                byteSize: 12,
                mediaType: "image/png",
            },
        })).toMatchObject({ status: "saved" });
    });

    it("keeps the retry fetch input strict and the fetch output additive", () => {
        expect(() => mediaRetryFetchInputSchema.parse({
            sourceId: "source-1",
            maxAttempts: 3,
            budgetBytes: 1024,
            policy: { images: "download", maxFileBytes: 1024, maxRunBytes: 2048 },
            unexpected: true,
        })).toThrow();
        expect(sourceFetchOutputSchema.parse({
            items: [],
            nextCursor: null,
        }).mediaBytesUsed).toBeUndefined();
        expect(sourceFetchOutputSchema.parse({
            items: [],
            nextCursor: null,
            mediaBytesUsed: 7,
        }).mediaBytesUsed).toBe(7);
    });
});

describe("post-ingest knowledge action contracts", () => {
    it("accepts libraryIngestOutputSchema with and without story/entry identifiers", () => {
        expect(libraryIngestOutputSchema.parse({
            createdEntry: false,
            revisedEntry: false,
            duplicateObservation: true,
        })).toEqual({
            createdEntry: false,
            revisedEntry: false,
            duplicateObservation: true,
        });
        expect(libraryIngestOutputSchema.parse({
            createdEntry: true,
            revisedEntry: false,
            duplicateObservation: false,
            storyId: "story-1",
            entryId: "entry-1",
            entryRevisionId: "rev-1",
        })).toEqual({
            createdEntry: true,
            revisedEntry: false,
            duplicateObservation: false,
            storyId: "story-1",
            entryId: "entry-1",
            entryRevisionId: "rev-1",
        });
        expect(() => libraryIngestOutputSchema.parse({
            createdEntry: true,
            revisedEntry: false,
            duplicateObservation: false,
            storyId: "",
        })).toThrow();
    });

    it("validates knowledge.enqueue-post-ingest@1 input and output schemas", () => {
        const parsedInput = knowledgeEnqueuePostIngestInputSchema.parse({
            planId: "plan-1",
            sourceId: "source-1",
            policy: { enabled: true },
            candidates: [{
                storyId: "story-1",
                entryId: "entry-1",
                entryRevisionId: "rev-1",
                triggerReason: "created",
            }],
        });
        expect(parsedInput.policy).toEqual({
            enabled: true,
            task: "story.summarize",
            maxStoriesPerRun: 3,
            includeRevised: false,
        });
        expect(() => knowledgeEnqueuePostIngestInputSchema.parse({
            ...parsedInput,
            unexpected: true,
        })).toThrow();

        const parsedOutput = knowledgeEnqueuePostIngestOutputSchema.parse({
            status: "enqueued",
            enqueuedRunIds: ["run-1"],
            enqueuedStoryIds: ["story-1"],
            skippedStoryCount: 0,
            cappedStoryCount: 1,
        });
        expect(parsedOutput.status).toBe("enqueued");
        expect(() => knowledgeEnqueuePostIngestOutputSchema.parse({
            ...parsedOutput,
            status: "unknown",
        })).toThrow();
    });
});
