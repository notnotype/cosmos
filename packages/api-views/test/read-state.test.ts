import { describe, expect, it } from "vitest";

import {
    batchMarkStoriesReadCommandSchema,
    batchMarkStoriesReadResultSchema,
    collectionDetailSchema,
    exportedStoryReadStateSchema,
    feedItemSchema,
    feedQuerySchema,
    markStoryReadCommandSchema,
    markStoryUnreadCommandSchema,
    migrateStoryUserStateCommandSchema,
    readStateListQuerySchema,
    readStateListSchema,
    readStatusFilterSchema,
    savedViewConditionsSchema,
    savedViewSchema,
    searchQuerySchema,
    storyDetailSchema,
    storyReadStateSnapshotSchema,
    storyReadStatusSchema,
    storyUserStateMigrationResultSchema,
    topicMemberSchema,
    userDataExportSchema,
} from "../src/index.js";

describe("read-state contracts", () => {
    it("pins read status and filter enums", () => {
        expect(storyReadStatusSchema.options).toEqual(["unread", "updated", "read"]);
        expect(readStatusFilterSchema.options).toEqual([
            "unread",
            "updated",
            "read",
            "unread_or_updated",
        ]);
    });

    it("parses snapshot and command schemas with strict boundaries", () => {
        const snapshot = storyReadStateSnapshotSchema.parse({
            storyId: "story-1",
            status: "updated",
            lastSeenRevisionId: "rev-1",
            updatedSinceLastSeen: true,
            lastSeenAt: "2026-12-02T00:00:00.000Z",
        });
        expect(snapshot.status).toBe("updated");

        expect(markStoryReadCommandSchema.parse({ storyId: " story-1 " })).toEqual({
            storyId: "story-1",
        });
        expect(
            markStoryReadCommandSchema.parse({ storyId: "story-1", revisionId: "rev-2" }),
        ).toEqual({ storyId: "story-1", revisionId: "rev-2" });
        expect(() => markStoryReadCommandSchema.parse({ storyId: "   " })).toThrow();
        expect(() =>
            markStoryReadCommandSchema.parse({ storyId: "story-1", extra: true }),
        ).toThrow();

        expect(markStoryUnreadCommandSchema.parse({ storyId: "story-1" })).toEqual({
            storyId: "story-1",
        });
        expect(() =>
            markStoryUnreadCommandSchema.parse({ storyId: "story-1", extra: true }),
        ).toThrow();

        expect(
            batchMarkStoriesReadCommandSchema.parse({ storyIds: ["s1", " s2 "] }),
        ).toEqual({ storyIds: ["s1", "s2"] });
        expect(() => batchMarkStoriesReadCommandSchema.parse({ storyIds: [] })).toThrow();
        expect(() =>
            batchMarkStoriesReadCommandSchema.parse({
                storyIds: Array.from({ length: 101 }, (_, idx) => `s-${idx}`),
            }),
        ).toThrow();
        expect(() =>
            batchMarkStoriesReadCommandSchema.parse({ storyIds: ["s1"], extra: 1 }),
        ).toThrow();

        expect(
            batchMarkStoriesReadResultSchema.parse({ items: [snapshot], updatedCount: 1 }),
        ).toEqual({ items: [snapshot], updatedCount: 1 });
        expect(readStateListQuerySchema.parse({ storyIds: "s1,s2" })).toEqual({
            storyIds: "s1,s2",
        });
        expect(readStateListSchema.parse({ items: [snapshot] })).toEqual({
            items: [snapshot],
        });
        expect(
            exportedStoryReadStateSchema.parse({
                storyId: "story-1",
                lastSeenRevisionId: "rev-1",
                lastSeenAt: "2026-12-02T00:00:00.000Z",
                updatedAt: "2026-12-02T00:00:00.000Z",
            }),
        ).toMatchObject({ storyId: "story-1", lastSeenRevisionId: "rev-1" });
    });

    it("parses feedQuerySchema defaults and readStatus filters on feed/search/savedView", () => {
        expect(feedQuerySchema.parse({})).toEqual({ limit: 20 });
        expect(
            feedQuerySchema.parse({ cursor: "c1", limit: "15", readStatus: "unread_or_updated" }),
        ).toEqual({
            cursor: "c1",
            limit: 15,
            readStatus: "unread_or_updated",
        });
        expect(() => feedQuerySchema.parse({ readStatus: "unknown" })).toThrow();

        expect(searchQuerySchema.parse({ readStatus: "updated" })).toMatchObject({
            readStatus: "updated",
            limit: 20,
        });
        expect(savedViewConditionsSchema.parse({ readStatus: "unread" })).toEqual({
            readStatus: "unread",
        });
        expect(savedViewConditionsSchema.parse({ readStatus: null })).toEqual({
            readStatus: null,
        });
        expect(
            savedViewSchema.parse({
                id: "sv-1",
                name: "待读",
                text: null,
                sourceId: null,
                publishedAfter: null,
                publishedBefore: null,
                labelIds: [],
                topicIds: [],
                readStatus: "unread_or_updated",
                createdAt: "2026-12-02T00:00:00.000Z",
                updatedAt: "2026-12-02T00:00:00.000Z",
            }).readStatus,
        ).toBe("unread_or_updated");
    });

    it("keeps readState optional on projections and defaults readState=false on migration command", () => {
        const snapshot = {
            storyId: "story-1",
            status: "read" as const,
            lastSeenRevisionId: "rev-1",
            updatedSinceLastSeen: false,
            lastSeenAt: "2026-12-02T00:00:00.000Z",
        };

        expect(
            feedItemSchema.parse({
                storyId: "story-1",
                storyKind: "event",
                title: "Title",
                summary: null,
                entryId: "entry-1",
                sourceId: "source-1",
                sourceName: "Source",
                sourceKind: "rss",
                revisionId: "rev-1",
                publishedAt: null,
                assets: [],
                readState: snapshot,
            }).readState,
        ).toEqual(snapshot);

        expect(
            topicMemberSchema.parse({
                storyId: "story-1",
                role: "core",
                reason: null,
                actor: null,
                revision: 1,
                removed: false,
                readState: snapshot,
            }).readState,
        ).toEqual(snapshot);

        expect(
            collectionDetailSchema.parse({
                id: "col-1",
                name: "Collection",
                description: null,
                createdAt: "2026-12-02T00:00:00.000Z",
                updatedAt: "2026-12-02T00:00:00.000Z",
                stories: [
                    {
                        storyId: "story-1",
                        title: "Title",
                        addedAt: "2026-12-02T00:00:00.000Z",
                        readState: snapshot,
                    },
                ],
            }).stories[0]?.readState,
        ).toEqual(snapshot);

        expect(
            storyDetailSchema.parse({
                story: {
                    id: "story-1",
                    kind: "event",
                    subtype: null,
                    revisionId: "rev-1",
                    title: "Title",
                    summary: null,
                    producer: "system",
                    status: "active",
                    replacedBy: [],
                },
                entry: null,
                entries: [],
                entities: [],
                topics: [],
                labels: [],
                favorited: false,
                evidence: [],
                readState: snapshot,
            }).readState,
        ).toEqual(snapshot);

        expect(
            migrateStoryUserStateCommandSchema.parse({ targetStoryId: "story-2" }).readState,
        ).toBe(false);
        expect(
            storyUserStateMigrationResultSchema.parse({
                sourceStoryId: "story-1",
                targetStoryId: "story-2",
                favorite: { moved: 0, deduped: 0 },
                labelAssignments: { moved: 0, deduped: 0 },
                collectionItems: { moved: 0, deduped: 0 },
                annotations: { moved: 0, deduped: 0 },
                spotlightPlacements: { moved: 0, deduped: 0 },
                readState: { moved: 1, deduped: 0 },
            }).readState,
        ).toEqual({ moved: 1, deduped: 0 });

        expect(
            userDataExportSchema.parse({
                schemaVersion: 1,
                exportedAt: "2026-12-02T00:00:00.000Z",
                counts: {
                    labels: 0,
                    collections: 0,
                    favorites: 0,
                    annotations: 0,
                    savedViews: 0,
                    boards: 0,
                    spotlightPlacements: 0,
                    readStates: 1,
                    targets: 0,
                },
                data: {
                    labels: [],
                    collections: [],
                    favorites: [],
                    annotations: [],
                    savedViews: [],
                    boards: [],
                    spotlightPlacements: [],
                    readStates: [
                        {
                            storyId: "story-1",
                            lastSeenRevisionId: "rev-1",
                            lastSeenAt: "2026-12-02T00:00:00.000Z",
                            updatedAt: "2026-12-02T00:00:00.000Z",
                        },
                    ],
                    targets: [],
                },
            }).counts.readStates,
        ).toBe(1);
    });
});
