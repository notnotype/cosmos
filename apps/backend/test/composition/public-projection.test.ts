import { describe, expect, it, vi } from "vitest";
import { ContentController } from "../../src/modules/content/index.js";
import { StoryController } from "../../src/modules/story/index.js";
import { withPipes } from "../fixtures/controller-pipe-invoker.js";

const STORAGE_KEY = "sha256/00/public-projection-fixture";

function assetFixture(id = "asset-1") {
    return {
        id,
        kind: "image",
        status: "saved",
        sourceUrl: "https://example.test/pic.png",
        storageKey: STORAGE_KEY,
        mimeType: "image/png",
        byteSize: 12,
        errorMessage: null,
        errorCode: null,
        attemptCount: 1,
    };
}

function revisionFixture() {
    return {
        id: "revision-1",
        revision: 1,
        title: "Fixture title",
        summary: null,
        contentText: "Fixture body",
        webUrl: null,
        contentKind: "article",
        publisher: null,
        publishedAt: null,
        assets: [assetFixture()],
    };
}

function entryDetailFixture(id = "entry-1") {
    return {
        id,
        sourceId: "source-1",
        sourceName: "Source One",
        sourceKind: "rss",
        currentRevisionId: "revision-1",
        metrics: null,
        revisions: [revisionFixture()],
        observations: [],
        relatedStories: [],
        relations: [],
    };
}

function feedItemFixture() {
    return {
        storyId: "story-1",
        storyKind: "event",
        title: "Fixture title",
        summary: null,
        entryId: "entry-1",
        sourceId: "source-1",
        sourceName: "Source One",
        sourceKind: "rss",
        revisionId: "revision-1",
        publishedAt: null,
        assets: [assetFixture()],
    };
}

function entryListItemFixture() {
    return {
        id: "entry-1",
        sourceId: "source-1",
        sourceName: "Source One",
        sourceKind: "rss",
        storyId: "story-1",
        currentRevisionId: "revision-1",
        title: "Fixture title",
        summary: null,
        webUrl: null,
        contentKind: "article",
        publisher: null,
        metrics: null,
        publishedAt: null,
        updatedAt: "2026-09-18T00:00:00.000Z",
        revisionCount: 1,
        observationCount: 1,
        assets: [assetFixture()],
    };
}

function storyDetailFixture() {
    const entry = entryDetailFixture();
    return {
        story: {
            id: "story-1",
            kind: "event",
            subtype: null,
            revisionId: "story-revision-1",
            title: "Fixture title",
            summary: null,
            timeRange: null,
            keyFacts: [],
            status: "active",
            replacedBy: [],
        },
        entry,
        entries: [entry],
        entities: [],
        topics: [],
        labels: [],
        favorited: false,
        evidence: [],
    };
}

const readRoutes: Array<{ route: string; call: () => Promise<unknown> }> = [
    {
        route: "GET /feed",
        call: () => withPipes(new ContentController({
            feed: vi.fn().mockResolvedValue({ items: [feedItemFixture()], nextCursor: null }),
        } as never)).feed(undefined, undefined),
    },
    {
        route: "GET /search",
        call: () => withPipes(new ContentController({
            search: vi.fn().mockResolvedValue({ items: [{ ...feedItemFixture(), rank: 0.5 }], nextCursor: null }),
        } as never)).search({} as never),
    },
    {
        route: "GET /entries",
        call: () => withPipes(new ContentController({
            entries: vi.fn().mockResolvedValue({ items: [entryListItemFixture()], nextCursor: null }),
        } as never)).entries({} as never),
    },
    {
        route: "GET /stories/:storyId",
        call: () => withPipes(new StoryController({
            story: vi.fn().mockResolvedValue(storyDetailFixture()),
        } as never)).story("story-1"),
    },
    {
        route: "GET /entries/:entryId",
        call: () => withPipes(new ContentController({
            entry: vi.fn().mockResolvedValue(entryDetailFixture()),
        } as never)).entry("entry-1"),
    },
    {
        route: "GET /revisions/:revisionId",
        call: () => withPipes(new ContentController({
            revision: vi.fn().mockResolvedValue({
                ...revisionFixture(),
                entryId: "entry-1",
                sourceId: "source-1",
                sourceName: "Source One",
                sourceKind: "rss",
            }),
        } as never)).revision("revision-1"),
    },
];

describe("Product API public projection", () => {
    it.each(readRoutes)("$route does not expose the internal asset storage key", async ({ call }) => {
        const result = await call();
        expect(JSON.stringify(result)).not.toContain("storageKey");
    });

    it("keeps every public asset field of GET /feed", async () => {
        const result = await withPipes(new ContentController({
            feed: vi.fn().mockResolvedValue({ items: [feedItemFixture()], nextCursor: null }),
        } as never)).feed(undefined, undefined);
        const items = (result as { items: Array<{ assets: Array<Record<string, unknown>> }> }).items;
        expect(items[0]!.assets[0]).toEqual({
            id: "asset-1",
            kind: "image",
            status: "saved",
            sourceUrl: "https://example.test/pic.png",
            mimeType: "image/png",
            byteSize: 12,
            errorMessage: null,
            errorCode: null,
            attemptCount: 1,
        });
    });
});
