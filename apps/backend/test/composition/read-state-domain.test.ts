import { BadRequestException } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { StoryNotFoundError } from "@cosmos/backend";
import { describe, expect, it } from "vitest";

import { mapDomainCommandError } from "../../src/shared/http/index.js";
import { PrismaCosmosRepository } from "../../src/composition/index.js";
import { withRepository } from "../fixtures/storage-index.fixtures.js";

describe("read state domain (REC-015 / LIB-005)", () => {
    it("projects unread initially across story, feed, search, collection and topic, and updates them on mark/revision/unread", async () => {
        await withRepository("read-state-domain", async (repository, prisma) => {
            await seedStories(prisma);
            const collection = await repository.createCollection({ name: "待读清单" });
            await repository.addCollectionItem({ collectionId: collection.id, storyId: "story-a" });
            await repository.addCollectionItem({ collectionId: collection.id, storyId: "story-b" });
            const topic = await repository.createTopic({
                title: "追踪专题",
                purpose: "验证成员阅读状态",
                scope: null,
                seedStoryId: "story-a",
            });
            await repository.addTopicMember({
                topicId: topic!.topic.id,
                storyId: "story-b",
                role: "core",
            });

            // 1. Initial unread projection across all surfaces
            const initialStory = await repository.story("story-a");
            expect(initialStory?.readState).toEqual({
                storyId: "story-a",
                status: "unread",
                lastSeenRevisionId: null,
                updatedSinceLastSeen: false,
                lastSeenAt: null,
            });
            const initialFeed = await repository.feed({ limit: 20 });
            expect(initialFeed.items.map((item) => item.readState)).toEqual([
                expect.objectContaining({ storyId: "story-a", status: "unread", lastSeenRevisionId: null }),
                expect.objectContaining({ storyId: "story-b", status: "unread", lastSeenRevisionId: null }),
                expect.objectContaining({ storyId: "story-c", status: "unread", lastSeenRevisionId: null }),
            ]);
            const initialSearch = await repository.search({ limit: 20 });
            expect(initialSearch.items.every((item) => item.readState?.status === "unread")).toBe(true);
            const initialCollection = await repository.collection(collection.id);
            expect(initialCollection?.stories.map((item) => item.readState?.status)).toEqual(["unread", "unread"]);
            const initialTopic = await repository.topic(topic!.topic.id);
            expect(initialTopic?.members.map((member) => member.readState?.status)).toEqual(["unread", "unread"]);

            // 2. markStoryRead -> read + event, idempotent second call emits no duplicate event
            const marked = await repository.markStoryRead({ storyId: "story-a" });
            expect(marked).toMatchObject({
                storyId: "story-a",
                status: "read",
                lastSeenRevisionId: "rev-a-1",
                updatedSinceLastSeen: false,
            });
            expect(marked.lastSeenAt).not.toBeNull();
            expect(await prisma.domainEvent.count({
                where: { type: "read_state.marked_read.v1" },
            })).toBe(1);

            const idempotent = await repository.markStoryRead({ storyId: "story-a" });
            expect(idempotent).toEqual(marked);
            expect(await prisma.domainEvent.count({
                where: { type: "read_state.marked_read.v1" },
            })).toBe(1);

            // 3. Revision update transitions read -> updated while preserving lastSeenRevisionId
            const updatedStory = await repository.updateStoryRevision({
                storyId: "story-a",
                baseRevisionId: "rev-a-1",
                title: "Story a v2",
                summary: "补充新进展",
                kind: "document",
                subtype: null,
            });
            expect(updatedStory?.readState).toMatchObject({
                storyId: "story-a",
                status: "updated",
                lastSeenRevisionId: "rev-a-1",
                updatedSinceLastSeen: true,
                lastSeenAt: marked.lastSeenAt,
            });

            // Topic & Collection reflect mixed read/updated/unread accurately
            await repository.markStoryRead({ storyId: "story-b" });
            const mixedCollection = await repository.collection(collection.id);
            expect(new Map(mixedCollection!.stories.map((item) => [item.storyId, item.readState?.status]))).toEqual(
                new Map([
                    ["story-a", "updated"],
                    ["story-b", "read"],
                ]),
            );
            const mixedTopic = await repository.topic(topic!.topic.id);
            expect(new Map(mixedTopic!.members.map((member) => [member.storyId, member.readState?.status]))).toEqual(
                new Map([
                    ["story-a", "updated"],
                    ["story-b", "read"],
                ]),
            );

            // 4. markStoryUnread -> unread + event, repeated call is idempotent
            const unmarked = await repository.markStoryUnread({ storyId: "story-a" });
            expect(unmarked).toEqual({
                storyId: "story-a",
                status: "unread",
                lastSeenRevisionId: null,
                updatedSinceLastSeen: false,
                lastSeenAt: null,
            });
            expect(await prisma.domainEvent.count({
                where: { type: "read_state.marked_unread.v1" },
            })).toBe(1);

            const unmarkedAgain = await repository.markStoryUnread({ storyId: "story-a" });
            expect(unmarkedAgain).toEqual(unmarked);
            expect(await prisma.domainEvent.count({
                where: { type: "read_state.marked_unread.v1" },
            })).toBe(1);

            // 5. listReadStates supports filtered & unfiltered queries
            const listedFiltered = await repository.listReadStates({
                storyIds: ["story-a", "story-b", "story-a", "missing-story"],
            });
            expect(listedFiltered.items.map((item) => [item.storyId, item.status])).toEqual([
                ["story-a", "unread"],
                ["story-b", "read"],
            ]);
            const listedAll = await repository.listReadStates();
            expect(listedAll.items.map((item) => [item.storyId, item.status])).toEqual([
                ["story-b", "read"],
            ]);
        });
    });

    it("validates explicit revisionId and missing storyId with mapped domain errors", async () => {
        await withRepository("read-state-domain", async (repository, prisma) => {
            await seedStories(prisma);
            await prisma.story.create({ data: { id: "story-no-rev", kind: "document" } });

            await expect(repository.markStoryRead({ storyId: "story-missing" }))
                .rejects.toBeInstanceOf(StoryNotFoundError);
            await expect(repository.markStoryUnread({ storyId: "story-missing" }))
                .rejects.toBeInstanceOf(StoryNotFoundError);

            const crossStoryErr = await repository.markStoryRead({
                storyId: "story-a",
                revisionId: "rev-b-1",
            }).catch((error) => error);
            expect(crossStoryErr).toMatchObject({ code: "validation" });
            expect(() => mapDomainCommandError(crossStoryErr)).toThrow(BadRequestException);

            const missingRevErr = await repository.markStoryRead({
                storyId: "story-a",
                revisionId: "rev-does-not-exist",
            }).catch((error) => error);
            expect(missingRevErr).toMatchObject({ code: "validation" });
            expect(() => mapDomainCommandError(missingRevErr)).toThrow(BadRequestException);

            const noCurrentRevErr = await repository.markStoryRead({
                storyId: "story-no-rev",
            }).catch((error) => error);
            expect(noCurrentRevErr).toMatchObject({ code: "validation" });
            expect(() => mapDomainCommandError(noCurrentRevErr)).toThrow(BadRequestException);
        });
    });

    it("supports batchMarkStoriesRead, 4-mode feed/search filtering with cursor pagination, and SavedView readStatus", async () => {
        await withRepository("read-state-domain", async (repository, prisma) => {
            await seedStories(prisma);

            // story-a -> updated, story-b -> read, story-c -> unread
            await repository.markStoryRead({ storyId: "story-a" });
            await repository.updateStoryRevision({
                storyId: "story-a",
                baseRevisionId: "rev-a-1",
                title: "Story a updated",
                summary: null,
                kind: "document",
                subtype: null,
            });
            await repository.markStoryRead({ storyId: "story-b" });

            // 1. SavedView persists & returns readStatus
            const createdView = await repository.createSavedView({
                name: "待读队列",
                conditions: { readStatus: "unread_or_updated", labelIds: [], topicIds: [] },
            });
            expect(createdView.readStatus).toBe("unread_or_updated");
            const listedViews = await repository.listSavedViews();
            expect(listedViews.items[0]?.readStatus).toBe("unread_or_updated");

            // 2. feed({ readStatus }) & search({ readStatus }) across all 4 filters + pagination
            const expectedByFilter = {
                unread: ["story-c"],
                updated: ["story-a"],
                read: ["story-b"],
                unread_or_updated: ["story-a", "story-c"],
            } as const;

            for (const [filter, expectedStoryIds] of Object.entries(expectedByFilter)) {
                const feedPage = await repository.feed({
                    limit: 20,
                    readStatus: filter as keyof typeof expectedByFilter,
                });
                expect(feedPage.items.map((item) => item.storyId)).toEqual(expectedStoryIds);
                expect(feedPage.nextCursor).toBeNull();

                const searchPage = await repository.search({
                    limit: 20,
                    readStatus: filter as keyof typeof expectedByFilter,
                });
                expect(searchPage.items.map((item) => item.storyId)).toEqual(expectedStoryIds);
                expect(searchPage.nextCursor).toBeNull();
            }

            // Cursor pagination on unread_or_updated (2 items: story-a, story-c)
            const feedPage1 = await repository.feed({ limit: 1, readStatus: "unread_or_updated" });
            expect(feedPage1.items.map((item) => item.storyId)).toEqual(["story-a"]);
            expect(feedPage1.nextCursor).toBe("1");
            const feedPage2 = await repository.feed({
                limit: 1,
                cursor: feedPage1.nextCursor!,
                readStatus: "unread_or_updated",
            });
            expect(feedPage2.items.map((item) => item.storyId)).toEqual(["story-c"]);
            expect(feedPage2.nextCursor).toBeNull();

            const searchPage1 = await repository.search({ limit: 1, readStatus: "unread_or_updated" });
            expect(searchPage1.items.map((item) => item.storyId)).toEqual(["story-a"]);
            expect(searchPage1.nextCursor).toBe("1");
            const searchPage2 = await repository.search({
                limit: 1,
                cursor: searchPage1.nextCursor!,
                readStatus: "unread_or_updated",
            });
            expect(searchPage2.items.map((item) => item.storyId)).toEqual(["story-c"]);
            expect(searchPage2.nextCursor).toBeNull();

            // Update SavedView to clear readStatus
            const updatedView = await repository.updateSavedView({
                savedViewId: createdView.id,
                name: "全部队列",
                conditions: { readStatus: null, labelIds: [], topicIds: [] },
            });
            expect(updatedView?.readStatus).toBeNull();

            // 3. batchMarkStoriesRead updates unread/updated, skips already-read and nonexistent IDs
            const batchResult = await repository.batchMarkStoriesRead({
                storyIds: ["story-a", "story-b", "story-c", "story-a", "missing-story"],
            });
            expect(batchResult.updatedCount).toBe(2);
            expect(batchResult.items.map((item) => [item.storyId, item.status])).toEqual([
                ["story-a", "read"],
                ["story-b", "read"],
                ["story-c", "read"],
            ]);
            const batchEvents = await prisma.domainEvent.findMany({
                where: { type: "read_state.batch_marked_read.v1" },
            });
            expect(batchEvents).toHaveLength(1);
            expect(JSON.parse(batchEvents[0]!.payloadJson)).toEqual({
                storyIds: ["story-a", "story-c"],
                count: 2,
            });

            // Re-running batch on all-read stories emits no extra event
            const noopBatch = await repository.batchMarkStoriesRead({
                storyIds: ["story-a", "story-b", "story-c"],
            });
            expect(noopBatch.updatedCount).toBe(0);
            expect(await prisma.domainEvent.count({
                where: { type: "read_state.batch_marked_read.v1" },
            })).toBe(1);
        });
    });

    it("preserves or dedupes read state accurately on Story merge", async () => {
        await withRepository("read-state-domain", async (repository, prisma) => {
            await seedStories(prisma);

            // (a) canonical (story-a) unread + obsolete (story-b) read ->
            // canonical inherits obsolete StoryReadState and projects updated.
            const obsoleteRead = await repository.markStoryRead({ storyId: "story-b" });
            await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-b"],
                actor: "user",
                reason: "合并同事件",
            });
            const canonicalAfterMovedMerge = await repository.story("story-a");
            expect(canonicalAfterMovedMerge?.readState).toEqual({
                storyId: "story-a",
                status: "updated",
                lastSeenRevisionId: "rev-b-1",
                updatedSinceLastSeen: true,
                lastSeenAt: obsoleteRead.lastSeenAt,
            });
            expect(await prisma.storyReadState.findUnique({ where: { storyId: "story-b" } })).toBeNull();

            // Alias resolution after merge: querying story-b resolves to story-a
            const viaAlias = await repository.listReadStates({ storyIds: ["story-b"] });
            expect(viaAlias.items).toEqual([canonicalAfterMovedMerge?.readState]);

            // (b) canonical (story-a) read + obsolete (story-c) read ->
            // canonical retains its own StoryReadState and obsolete row is removed.
            const canonicalRead = await repository.markStoryRead({ storyId: "story-a" });
            await repository.markStoryRead({ storyId: "story-c" });
            await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-c"],
                actor: "user",
                reason: "继续合并",
            });
            const canonicalAfterDedupedMerge = await repository.story("story-a");
            expect(canonicalAfterDedupedMerge?.readState).toEqual(canonicalRead);
            expect(await prisma.storyReadState.findUnique({ where: { storyId: "story-c" } })).toBeNull();

            const mergeEvents = await prisma.domainEvent.findMany({
                where: { type: "read_state.merged.v1" },
                orderBy: { sequence: "asc" },
            });
            expect(mergeEvents).toHaveLength(2);
            expect(JSON.parse(mergeEvents[0]!.payloadJson)).toMatchObject({
                canonicalStoryId: "story-a",
                obsoleteStoryId: "story-b",
                mode: "moved",
            });
            expect(JSON.parse(mergeEvents[1]!.payloadJson)).toMatchObject({
                canonicalStoryId: "story-a",
                obsoleteStoryId: "story-c",
                mode: "deduped",
            });
        });
    });
});

async function seedStories(prisma: PrismaClient): Promise<void> {
    await prisma.sourceInstance.create({
        data: {
            id: "source-a",
            name: "source-a",
            kind: "rss",
            sourceDefinitionRef: "source.rss@1",
            operationId: "fetch",
            configJson: "{}",
            enabled: true,
        },
    });
    const rows = [
        { entryId: "entry-a", suffix: "a", updatedAt: new Date("2026-12-01T12:00:00.000Z") },
        { entryId: "entry-b", suffix: "b", updatedAt: new Date("2026-12-01T11:00:00.000Z") },
        { entryId: "entry-c", suffix: "c", updatedAt: new Date("2026-12-01T10:00:00.000Z") },
    ] as const;

    for (const row of rows) {
        const storyId = `story-${row.suffix}`;
        await prisma.entry.create({
            data: {
                id: row.entryId,
                sourceInstanceId: "source-a",
                canonicalExternalId: `external:${row.entryId}`,
                updatedAt: row.updatedAt,
            },
        });
        await prisma.entryRevision.create({
            data: {
                id: `er-${row.entryId}-1`,
                entryId: row.entryId,
                revision: 1,
                title: row.entryId,
                contentText: `${row.entryId} body`,
                contentFingerprint: `fp-${row.entryId}`,
            },
        });
        await prisma.story.create({ data: { id: storyId, kind: "document" } });
        await prisma.storyRevision.create({
            data: {
                id: `rev-${row.suffix}-1`,
                storyId,
                revision: 1,
                fingerprint: `fp-story-${row.suffix}`,
                title: `Story ${row.suffix}`,
                summary: null,
            },
        });
        await prisma.story.update({
            where: { id: storyId },
            data: { currentRevisionId: `rev-${row.suffix}-1` },
        });
        await prisma.entry.update({
            where: { id: row.entryId },
            data: { storyId, currentRevisionId: `er-${row.entryId}-1`, updatedAt: row.updatedAt },
        });
    }
}
