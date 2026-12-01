import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { StoryDeepReadSnapshotReader, StoryDeepReadWorkflowControl } from "@cosmos/backend";
import { deepReadArtifactListSchema, deepReadGenerationSchema, storyDetailSchema, type StoryDetail } from "@cosmos/api-views";
import type { Logger } from "@cosmos/logging";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { StoryDeepReadController, type StoryDeepReadControl } from "../../../src/modules/story/controller/story-deep-read.controller.js";
import { StoryDeepReadError } from "../../../src/modules/story/application/story-deep-read-preparation.js";
import { RequestExceptionFilter, storyDeepReadBodyParserError } from "../../../src/shared/http/request-logging.js";
import { configureModelConfigurationBodyParsers } from "../../../src/shared/http/model-configuration-body-parser.js";

const captured = vi.hoisted(() => {
    const readers: StoryDeepReadSnapshotReader[] = [];
    return { readers, story: vi.fn<(id: string) => Promise<StoryDetail | null>>() };
});

vi.mock("../../../src/modules/story/index.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../src/modules/story/index.js")>();
    return {
        ...actual,
        PrismaStoryReadAdapter: class {
            story = captured.story;
            resolveCanonicalStoryId = vi.fn(async (id: string) => id);
            isStoryShell = vi.fn(async () => false);
        },
        StoryDeepReadWorkflowControl: class {
            constructor(options: ConstructorParameters<typeof StoryDeepReadWorkflowControl>[0]) {
                captured.readers.push(options.stories);
            }
        },
    };
});

vi.mock("../../../src/shared/storage/index.js", async (importOriginal) => {
    const actual = await importOriginal<typeof import("../../../src/shared/storage/index.js")>();
    return {
        ...actual,
        BackendStorageRuntime: class {
            roots = { dataRoot: "" };
            prisma = {};
            blobs = {};
            secrets = {};
            uow = {};
            initialize = vi.fn(async () => undefined);
            close = vi.fn(async () => undefined);
        },
    };
});

vi.mock("@cosmos/logging", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@cosmos/logging")>();
    return { ...actual, createLogger: () => ({}) };
});

// Import the production composition, replacing infrastructure constructors before they can perform I/O.
import "../../../src/app.module.js";

function storyDetail(count: number, withoutRevision = -1): StoryDetail {
    const entries = Array.from({ length: count }, (_, index) => ({
        id: `entry-${index}`,
        sourceId: "source-1",
        sourceName: "Fixture",
        sourceKind: "rss",
        currentRevisionId: index === withoutRevision ? "" : `entry-revision-${index}`,
        metrics: null,
        revisions: [],
        observations: [],
        relatedStories: [],
        relations: [],
    }));
    return storyDetailSchema.parse({
        story: {
            id: "story-1",
            kind: "event",
            subtype: null,
            revisionId: "story-revision-1",
            title: "Fixture",
            summary: null,
            producer: "human",
            status: "active",
            replacedBy: [],
        },
        entry: entries[0],
        entries,
        entities: [],
        topics: [],
        labels: [],
        favorited: false,
        evidence: [],
    });
}

function reader(): StoryDeepReadSnapshotReader {
    expect(captured.readers).toHaveLength(1);
    const value = captured.readers[0];
    if (!value) throw new Error("Deep-read reader was not assembled");
    return value;
}

describe("AppModule deep-read snapshot reader", () => {
    it.each([1, 2, 3, 4, 5, 6, 7])("freezes %s members once in repository order despite the primary alias", async (count) => {
        const detail = storyDetail(count);
        expect(detail.entry?.id).toBe(detail.entries[0]?.id);
        captured.story.mockResolvedValue(detail);
        const snapshot = await reader().readStory("story-1");
        expect(snapshot).toEqual({
            storyId: "story-1",
            storyRevisionId: "story-revision-1",
            sources: detail.entries.map((entry) => ({ entryId: entry.id, entryRevisionId: entry.currentRevisionId })),
        });
        expect(snapshot?.sources).toHaveLength(count);
        expect(snapshot?.sources.filter((source) => source.entryId === "entry-0")).toHaveLength(1);
        expect(captured.story).toHaveBeenLastCalledWith("story-1");
    });

    it("skips members without a revision, including the primary alias", async () => {
        captured.story.mockResolvedValue(storyDetail(3, 0));
        expect(await reader().readStory("story-1")).toEqual({
            storyId: "story-1",
            storyRevisionId: "story-revision-1",
            sources: [
                { entryId: "entry-1", entryRevisionId: "entry-revision-1" },
                { entryId: "entry-2", entryRevisionId: "entry-revision-2" },
            ],
        });
    });

    it("returns null for a missing Story", async () => {
        captured.story.mockResolvedValue(null);
        expect(await reader().readStory("missing")).toBeNull();
    });
});

describe("StoryDeepReadController cancel and global list endpoints", () => {
    const generation = deepReadGenerationSchema.parse({
        runId: "run/1",
        storyId: "story/1",
        status: "cancelled",
        modelId: "model-1",
        provider: null,
        model: null,
        createdAt: "2026-11-19T00:00:00.000Z",
        publishedRevision: null,
        errorCode: null,
    });
    const emptyList = deepReadArtifactListSchema.parse({ items: [] });
    const control = {
        enqueueStoryDeepRead: vi.fn<StoryDeepReadControl["enqueueStoryDeepRead"]>(),
        getDeepReadGeneration: vi.fn<StoryDeepReadControl["getDeepReadGeneration"]>(),
        getDeepReadArtifact: vi.fn<StoryDeepReadControl["getDeepReadArtifact"]>(),
        getDeepReadRevision: vi.fn<StoryDeepReadControl["getDeepReadRevision"]>(),
        cancelDeepReadGeneration: vi.fn<StoryDeepReadControl["cancelDeepReadGeneration"]>(),
        listDeepReadArtifacts: vi.fn<StoryDeepReadControl["listDeepReadArtifacts"]>(),
    };
    const testLogger: Logger = {
        child: () => testLogger,
        withContext: (_context, use) => use(),
        debug() {}, info() {}, warn() {}, error() {},
        async close() {},
    };
    let app: NestExpressApplication;
    let origin: string;

    beforeAll(async () => {
        @Module({
            controllers: [StoryDeepReadController],
            providers: [{ provide: "COSMOS_STORY_DEEP_READ_CONTROL", useValue: control }],
        })
        class TestControllerModule {}
        app = await NestFactory.create<NestExpressApplication>(TestControllerModule, { logger: false, bodyParser: false });
        configureModelConfigurationBodyParsers(app);
        app.use(storyDeepReadBodyParserError);
        app.setGlobalPrefix("api/v1");
        app.useGlobalFilters(new RequestExceptionFilter(testLogger));
        await app.listen(0, "127.0.0.1");
        origin = await app.getUrl();
    });

    afterAll(async () => {
        await app?.close();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        control.cancelDeepReadGeneration.mockResolvedValue(generation);
        control.listDeepReadArtifacts.mockResolvedValue(emptyList);
    });

    it("POST cancellations returns 200 and maps validation/not_found/conflict", async () => {
        const ok = await fetch(`${origin}/api/v1/stories/story%2F1/deep-reads/generations/run%2F1/cancellations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
        });
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual(generation);
        expect(control.cancelDeepReadGeneration).toHaveBeenCalledWith("story/1", "run/1");

        const bad = await fetch(`${origin}/api/v1/stories/%20/deep-reads/generations/run-1/cancellations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
        });
        expect(bad.status).toBe(400);
        expect(control.cancelDeepReadGeneration).toHaveBeenCalledTimes(1);

        control.cancelDeepReadGeneration.mockRejectedValueOnce(new StoryDeepReadError("not_found"));
        const notFound = await fetch(`${origin}/api/v1/stories/story-1/deep-reads/generations/missing/cancellations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
        });
        expect(notFound.status).toBe(404);
        expect(await notFound.json()).toMatchObject({ code: "not_found" });

        control.cancelDeepReadGeneration.mockRejectedValueOnce(new StoryDeepReadError("conflict"));
        const conflict = await fetch(`${origin}/api/v1/stories/story-1/deep-reads/generations/done/cancellations`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
        });
        expect(conflict.status).toBe(409);
        expect(await conflict.json()).toMatchObject({ code: "conflict" });
    });

    it("GET /api/v1/deep-reads defaults limit to 20, accepts 1..100, and rejects invalid limits", async () => {
        const defaultRes = await fetch(`${origin}/api/v1/deep-reads`);
        expect(defaultRes.status).toBe(200);
        expect(await defaultRes.json()).toEqual(emptyList);
        expect(control.listDeepReadArtifacts).toHaveBeenLastCalledWith(20);

        const explicitRes = await fetch(`${origin}/api/v1/deep-reads?limit=50`);
        expect(explicitRes.status).toBe(200);
        expect(control.listDeepReadArtifacts).toHaveBeenLastCalledWith(50);

        for (const raw of ["", "0", "01", "101", "-5", "abc"]) {
            const invalid = await fetch(`${origin}/api/v1/deep-reads?limit=${encodeURIComponent(raw)}`);
            expect(invalid.status).toBe(400);
            expect(await invalid.json()).toMatchObject({ code: "validation_failed" });
        }
        expect(control.listDeepReadArtifacts).toHaveBeenCalledTimes(2);
    });
});
