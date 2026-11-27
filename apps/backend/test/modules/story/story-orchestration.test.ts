import { PrismaClient } from "@prisma/client";
import { StoryMergeConflictError, StoryNotFoundError, StoryRevisionConflictError } from "@cosmos/backend";
import { describe, expect, it } from "vitest";

import { withRepository } from "../../fixtures/storage-index.fixtures.js";

describe("Story orchestration commands", () => {
    it("moves entries, versions revisions with CAS, and merges Stories via canonical alias", async () => {
        await withRepository("story-orchestration", async (repository, prisma) => {
            await seedStories(prisma);

            // moveEntryToStory: entry-b joins story-a, old Story row keeps no members.
            const moved = await repository.moveEntryToStory({
                entryId: "entry-b",
                storyId: "story-a",
                actor: "user",
                reason: "same event",
            });
            expect(moved?.story.id).toBe("story-a");
            expect((await prisma.entry.findUnique({
                where: { id: "entry-b" },
                select: { storyId: true },
            }))?.storyId).toBe("story-a");
            expect(await prisma.storyAlias.count()).toBe(0);

            // updateStoryRevision appends only when display fields change; stale base conflicts.
            const updated = await repository.updateStoryRevision({
                storyId: "story-a",
                baseRevisionId: "rev-a-1",
                title: "Merged event title",
                summary: null,
                kind: "event",
                subtype: null,
                actor: "user",
                reason: "retitle",
            });
            expect(updated?.story.revisionId).not.toBe("rev-a-1");
            expect(await prisma.storyRevision.count({
                where: { storyId: "story-a" },
            })).toBe(2);
            const noOp = await repository.updateStoryRevision({
                storyId: "story-a",
                baseRevisionId: updated!.story.revisionId,
                title: "Merged event title",
                summary: null,
                kind: "event",
                subtype: null,
            });
            expect(noOp?.story.revisionId).toBe(updated?.story.revisionId);
            await expect(repository.updateStoryRevision({
                storyId: "story-a",
                baseRevisionId: "rev-a-1",
                title: "Stale edit",
                summary: null,
                kind: "event",
                subtype: null,
            })).rejects.toBeInstanceOf(StoryRevisionConflictError);

            // merge: story-c members move to canonical story-a; old id redirects.
            const merged = await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-c"],
                actor: "user",
                reason: "duplicate coverage",
            });
            expect(merged?.story.id).toBe("story-a");
            const alias = await prisma.storyAlias.findUnique({
                where: { id: "story-c" },
            });
            expect(alias?.canonicalStoryId).toBe("story-a");
            expect((await prisma.entry.findUnique({
                where: { id: "entry-c" },
                select: { storyId: true },
            }))?.storyId).toBe("story-a");
            const redirected = await repository.story("story-c");
            expect(redirected?.story.id).toBe("story-a");

            // obsolete Story rows and their revisions are preserved.
            const obsoleteStory = await prisma.story.findUnique({
                where: { id: "story-c" },
                include: { revisions: true, entries: true },
            });
            expect(obsoleteStory?.revisions).toHaveLength(1);
            expect(obsoleteStory?.entries).toHaveLength(0);

            // already-merged and missing Stories are rejected.
            await expect(repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-c"],
            })).rejects.toBeInstanceOf(StoryMergeConflictError);
            await expect(repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-missing"],
            })).rejects.toBeInstanceOf(StoryNotFoundError);
            await expect(repository.moveEntryToStory({
                entryId: "entry-b",
                storyId: "story-missing",
            })).rejects.toBeInstanceOf(StoryNotFoundError);

            // Domain events record each orchestration with actor/reason.
            const events = await repository.events({ afterSequence: 0, limit: 10 });
            const types = events.map((event) => event.type);
            expect(types).toEqual([
                "story.entry_moved.v1",
                "story.revision_created.v1",
                "story.merged.v1",
            ]);
        });
    });

    it("returns null when moving a missing entry and merges into itself is rejected", async () => {
        await withRepository("story-orchestration-missing", async (repository, prisma) => {
            await seedStories(prisma);
            await expect(repository.moveEntryToStory({
                entryId: "entry-missing",
                storyId: "story-a",
            })).resolves.toBeNull();
            await expect(repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-a"],
            })).rejects.toBeInstanceOf(StoryMergeConflictError);
        });
    });

    it("merges two single-member Stories into a canonical Story with exactly two members", async () => {
        await withRepository("story-orchestration-member-count", async (repository, prisma) => {
            // story-a holds entry-a and story-b holds entry-b: the merged Story
            // must answer with exactly those two members, not with a count that
            // merely grew (ingest.spec.ts reads the same number back).
            await seedStories(prisma);
            const merged = await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-b"],
                actor: "user",
                reason: "duplicate coverage",
            });
            expect(merged?.story.id).toBe("story-a");

            const canonical = await repository.story("story-a");
            expect(canonical?.entries).toHaveLength(2);
            expect(canonical?.entries.map((entry) => entry.id).sort()).toEqual([
                "entry-a",
                "entry-b",
            ]);

            // The merged Story id redirects to the canonical row and reports the
            // same two members.
            const redirected = await repository.story("story-b");
            expect(redirected?.story.id).toBe("story-a");
            expect(redirected?.entries).toHaveLength(2);
        });
    });
});

async function seedStories(prisma: PrismaClient): Promise<void> {
    for (const id of ["source-a", "source-b"]) {
        await prisma.sourceInstance.create({
            data: {
                id,
                name: id,
                kind: "rss",
                sourceDefinitionRef: "source.rss@1",
                operationId: "fetch",
                configJson: "{}",
                enabled: true,
            },
        });
    }
    for (const [id, sourceId] of [
        ["entry-a", "source-a"],
        ["entry-b", "source-b"],
    ] as const) {
        await prisma.entry.create({
            data: {
                id,
                sourceInstanceId: sourceId,
                canonicalExternalId: `external:${id}`,
            },
        });
    }
    await prisma.entry.create({
        data: {
            id: "entry-c",
            sourceInstanceId: "source-b",
            canonicalExternalId: "external:entry-c",
        },
    });
    await prisma.entryRevision.createMany({
        data: [
            {
                id: "er-a-1",
                entryId: "entry-a",
                revision: 1,
                title: "Entry A",
                contentText: "entry-a body",
                contentFingerprint: "fp-entry-a",
            },
            {
                id: "er-b-1",
                entryId: "entry-b",
                revision: 1,
                title: "Entry B",
                contentText: "entry-b body",
                contentFingerprint: "fp-entry-b",
            },
            {
                id: "er-c-1",
                entryId: "entry-c",
                revision: 1,
                title: "Entry C",
                contentText: "entry-c body",
                contentFingerprint: "fp-entry-c",
            },
        ],
    });
    await prisma.story.create({
        data: {
            id: "story-a",
            kind: "document",
        },
    });
    await prisma.story.create({
        data: {
            id: "story-b",
            kind: "document",
        },
    });
    await prisma.story.create({
        data: {
            id: "story-c",
            kind: "document",
        },
    });
    await prisma.storyRevision.createMany({
        data: [
            {
                id: "rev-a-1",
                storyId: "story-a",
                revision: 1,
                fingerprint: "fp-a",
                title: "Story A",
                summary: null,
            },
            {
                id: "rev-b-1",
                storyId: "story-b",
                revision: 1,
                fingerprint: "fp-b",
                title: "Story B",
                summary: null,
            },
            {
                id: "rev-c-1",
                storyId: "story-c",
                revision: 1,
                fingerprint: "fp-c",
                title: "Story C",
                summary: null,
            },
        ],
    });
    await prisma.story.update({
        where: { id: "story-a" },
        data: { currentRevisionId: "rev-a-1" },
    });
    await prisma.story.update({
        where: { id: "story-b" },
        data: { currentRevisionId: "rev-b-1" },
    });
    await prisma.story.update({
        where: { id: "story-c" },
        data: { currentRevisionId: "rev-c-1" },
    });
    await prisma.entry.update({
        where: { id: "entry-a" },
        data: { storyId: "story-a", currentRevisionId: "er-a-1" },
    });
    await prisma.entry.update({
        where: { id: "entry-b" },
        data: { storyId: "story-b", currentRevisionId: "er-b-1" },
    });
    await prisma.entry.update({
        where: { id: "entry-c" },
        data: { storyId: "story-c", currentRevisionId: "er-c-1" },
    });
}
