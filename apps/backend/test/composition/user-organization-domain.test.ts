import { PrismaClient } from "@prisma/client";
import { CollectionNotFoundError, AnnotationNotFoundError, SavedViewNotFoundError, EntryNotFoundError, LabelConflictError, LabelNotFoundError, StoryNotFoundError, TopicNotFoundError } from "@cosmos/backend";
import { type SavedView, type SearchQuery } from "@cosmos/api-views";
import { describe, expect, it } from "vitest";

import { PrismaCosmosRepository } from "../../src/composition/index.js";
import { withRepository } from "../fixtures/storage-index.fixtures.js";

describe("user organization domain commands", () => {
    it("creates and deletes labels with unique names and assignment counts", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const created = await repository.createLabel({ name: "AI" });
            expect(created.assignedCount).toBe(0);
            await expect(repository.createLabel({ name: "AI" }))
                .rejects.toBeInstanceOf(LabelConflictError);
            await repository.createLabel({ name: "  硬件 " });

            const list = await repository.listLabels();
            expect(list.items.map((item) => item.name)).toEqual(["AI", "硬件"]);
            expect(list.items[0].assignedCount).toBe(0);

            await repository.attachLabel({
                labelId: created.id,
                targetType: "story",
                targetId: "story-a",
            });
            expect((await repository.listLabels()).items
                .find((item) => item.id === created.id)!.assignedCount).toBe(1);

            await repository.deleteLabel(created.id);
            expect(await repository.label(created.id)).toBeNull();
            await expect(repository.deleteLabel(created.id))
                .rejects.toBeInstanceOf(LabelNotFoundError);
        });
    });

    /**
     * 标签改名（Task 36 切片 E）：原地改写而不是产生新版本；撞名与创建同一档错误；
     * 改名的落点必须对已有挂载透明——挂载按 labelId 关联，改名不该动任何 assignment。
     */
    it("renames a label in place and keeps its assignments and unique-name rule", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const label = await repository.createLabel({ name: "AI" });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-a",
            });
            const other = await repository.createLabel({ name: "硬件" });

            const renamed = await repository.updateLabel({ labelId: label.id, name: "  人工智能 " });
            expect(renamed.id).toBe(label.id);
            expect(renamed.name).toBe("人工智能");
            // 挂载数随行读出：改名不该让计数归零（改名不是重建）。
            expect(renamed.assignedCount).toBe(1);
            expect((await repository.listLabels()).items
                .find((item) => item.id === label.id)!.name).toBe("人工智能");

            // 撞名：与 createLabel 同一档冲突，且失败后原名不被改写。
            await expect(repository.updateLabel({ labelId: label.id, name: "硬件" }))
                .rejects.toBeInstanceOf(LabelConflictError);
            expect((await repository.listLabels()).items
                .find((item) => item.id === label.id)!.name).toBe("人工智能");

            // 改成自己现有的名字是 no-op 而不是冲突：唯一约束只挡别的行。
            await expect(repository.updateLabel({ labelId: other.id, name: "硬件" }))
                .resolves.toMatchObject({ name: "硬件" });

            await expect(repository.updateLabel({ labelId: "label-missing", name: "任意" }))
                .rejects.toBeInstanceOf(LabelNotFoundError);
        });
    });

    it("attaches labels to story/entry/topic targets and resolves titles on detail", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const topic = await repository.createTopic({
                title: "Jeff Dean 去向",
                purpose: "跟踪去向",
                scope: null,
            });
            const label = await repository.createLabel({ name: "关注" });

            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-a",
            });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "entry",
                targetId: "entry-a",
            });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "topic",
                targetId: topic!.topic.id,
            });
            // Attaching the same label again is an idempotent no-op.
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-a",
            });

            const detail = await repository.label(label.id);
            expect(detail?.assignedStories).toEqual([{ id: "story-a", title: "Story a" }]);
            expect(detail?.assignedEntries).toEqual([{ id: "entry-a", title: "entry-a" }]);
            expect(detail?.assignedTopics).toEqual([
                { id: topic!.topic.id, title: "Jeff Dean 去向" },
            ]);

            await repository.detachLabel({
                labelId: label.id,
                targetType: "entry",
                targetId: "entry-a",
            });
            expect((await repository.label(label.id))?.assignedEntries).toHaveLength(0);
            // Detaching a non-existent assignment is a no-op, not an error.
            await repository.detachLabel({
                labelId: label.id,
                targetType: "entry",
                targetId: "entry-a",
            });

            await expect(repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-missing",
            })).rejects.toBeInstanceOf(StoryNotFoundError);
            await expect(repository.attachLabel({
                labelId: label.id,
                targetType: "entry",
                targetId: "entry-missing",
            })).rejects.toBeInstanceOf(EntryNotFoundError);
            await expect(repository.attachLabel({
                labelId: label.id,
                targetType: "topic",
                targetId: "topic-missing",
            })).rejects.toBeInstanceOf(TopicNotFoundError);
            await expect(repository.attachLabel({
                labelId: "label-missing",
                targetType: "story",
                targetId: "story-a",
            })).rejects.toBeInstanceOf(LabelNotFoundError);
        });
    });

    it("manages collections and their Story membership", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const created = await repository.createCollection({
                name: "Reading",
                description: "稍后阅读",
            });
            expect(created.itemCount).toBe(0);

            const renamed = await repository.updateCollection({
                collectionId: created.id,
                name: "Read later",
                description: null,
            });
            expect(renamed.name).toBe("Read later");
            expect(renamed.itemCount).toBe(0);

            await repository.addCollectionItem({
                collectionId: created.id,
                storyId: "story-a",
            });
            await repository.addCollectionItem({
                collectionId: created.id,
                storyId: "story-b",
            });
            // Re-adding the same Story is an idempotent no-op.
            await repository.addCollectionItem({
                collectionId: created.id,
                storyId: "story-a",
            });
            expect((await repository.listCollections()).items[0].itemCount).toBe(2);

            const membership = await repository.listCollections({ storyId: "story-a" });
            expect(membership.items.find((item) => item.id === created.id)?.containsStory)
                .toBe(true);

            const detail = await repository.collection(created.id);
            expect(detail?.stories.map((item) => item.storyId)).toEqual(["story-a", "story-b"]);
            expect(detail?.stories[0].title).toBe("Story a");

            await repository.removeCollectionItem({
                collectionId: created.id,
                storyId: "story-a",
            });
            expect((await repository.collection(created.id))?.stories).toHaveLength(1);

            await expect(repository.addCollectionItem({
                collectionId: created.id,
                storyId: "story-missing",
            })).rejects.toBeInstanceOf(StoryNotFoundError);
            await expect(repository.addCollectionItem({
                collectionId: "collection-missing",
                storyId: "story-a",
            })).rejects.toBeInstanceOf(CollectionNotFoundError);
            await expect(repository.collection("collection-missing")).resolves.toBeNull();

            await repository.deleteCollection(created.id);
            await expect(repository.collection(created.id)).resolves.toBeNull();
            await expect(repository.deleteCollection(created.id))
                .rejects.toBeInstanceOf(CollectionNotFoundError);
        });
    });

    it("sets and unsets Story/Entry favorites and reflects them on Story detail", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const story = await repository.story("story-a");
            expect(story?.favorited).toBe(false);
            expect(story?.labels).toEqual([]);

            await repository.setFavorite({ targetType: "story", targetId: "story-a" });
            await repository.setFavorite({ targetType: "entry", targetId: "entry-a" });
            // Setting twice is an idempotent no-op.
            await repository.setFavorite({ targetType: "story", targetId: "story-a" });

            expect((await repository.story("story-a"))?.favorited).toBe(true);
            const favorites = await repository.listFavorites();
            expect(favorites.items).toHaveLength(2);

            await repository.unsetFavorite({ targetType: "story", targetId: "story-a" });
            expect((await repository.story("story-a"))?.favorited).toBe(false);
            expect((await repository.listFavorites()).items).toHaveLength(1);
            await repository.unsetFavorite({ targetType: "story", targetId: "story-a" });

            await expect(repository.setFavorite({
                targetType: "story",
                targetId: "story-missing",
            })).rejects.toBeInstanceOf(StoryNotFoundError);
            await expect(repository.setFavorite({
                targetType: "entry",
                targetId: "entry-missing",
            })).rejects.toBeInstanceOf(EntryNotFoundError);
        });
    });

    it("migrates collections, favorites and labels when Stories are merged", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            // Move path: obsolete story-b owns the only row.
            const reading = await repository.createCollection({ name: "Reading" });
            await repository.addCollectionItem({
                collectionId: reading.id,
                storyId: "story-b",
            });
            await repository.setFavorite({ targetType: "story", targetId: "story-b" });
            const label = await repository.createLabel({ name: "关注" });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-b",
            });

            await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-b"],
            });
            expect((await repository.collection(reading.id))?.stories.map((item) => item.storyId))
                .toEqual(["story-a"]);
            expect((await repository.listFavorites()).items.map((item) => item.targetId))
                .toContain("story-a");
            expect((await repository.story("story-a"))?.labels).toEqual([
                { id: label.id, name: "关注" },
            ]);
            // The obsolete alias is now resolved to canonical on further attaches.
            await repository.setFavorite({ targetType: "story", targetId: "story-b" });
            const favorites = await repository.listFavorites();
            expect(favorites.items.filter((item) => item.targetType === "story")).toHaveLength(1);
            expect((await repository.label(label.id))?.assignedStories).toHaveLength(1);

            // Collision path: obsolete story-c rows already exist on canonical.
            const shelf = await repository.createCollection({ name: "Shelf" });
            await repository.addCollectionItem({ collectionId: shelf.id, storyId: "story-a" });
            await repository.addCollectionItem({ collectionId: shelf.id, storyId: "story-c" });
            await repository.setFavorite({ targetType: "story", targetId: "story-c" });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-c",
            });

            await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-c"],
            });
            expect((await repository.collection(shelf.id))?.stories).toHaveLength(1);
            expect((await repository.story("story-a"))?.favorited).toBe(true);
            expect((await repository.label(label.id))?.assignedStories).toEqual([
                { id: "story-a", title: "Story a" },
            ]);
            const assignments = await prisma.labelAssignment.findMany({ where: { labelId: label.id } });
            expect(assignments).toHaveLength(1);

            const events = await repository.events({ afterSequence: 0, limit: 100 });
            expect(events.some((event) => event.type === "collection.item_merged.v1")).toBe(true);
            expect(events.some((event) => event.type === "label.assignment_merged.v1")).toBe(true);
        });
    });
    it("creates, edits and deletes annotations with target revision capture", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const created = await repository.createAnnotation({
                targetType: "story",
                targetId: "story-a",
                body: "值得跟进",
                quote: "原文片段",
                evidence: "上下文",
                actor: "user",
            });
            // Story targets capture the current StoryRevision at write time.
            expect(created.targetType).toBe("story");
            expect(created.targetId).toBe("story-a");
            expect(created.targetRevisionId).toBe("rev-a-1");
            expect(created.quote).toBe("原文片段");
            expect(created.actor).toBe("user");

            // Entry and topic targets carry no revision pointer.
            const onEntry = await repository.createAnnotation({
                targetType: "entry",
                targetId: "entry-a",
                body: "条目备注",
            });
            expect(onEntry.targetRevisionId).toBeNull();

            const topic = await repository.createTopic({
                title: "T",
                purpose: "P",
                scope: null,
            });
            await repository.createAnnotation({
                targetType: "topic",
                targetId: topic!.topic.id,
                body: "话题备注",
            });

            expect((await repository.listAnnotations({
                targetType: "story",
                targetId: "story-a",
            })).items).toHaveLength(1);
            expect((await repository.listAnnotations({
                targetType: "entry",
                targetId: "entry-a",
            })).items[0].body).toBe("条目备注");

            const updated = await repository.updateAnnotation({
                annotationId: created.id,
                body: "改后",
                quote: null,
                actor: "user",
            });
            expect(updated?.body).toBe("改后");
            expect(updated?.quote).toBeNull();

            await repository.deleteAnnotation(created.id);
            expect((await repository.listAnnotations({
                targetType: "story",
                targetId: "story-a",
            })).items).toHaveLength(0);

            await expect(repository.updateAnnotation({
                annotationId: "annotation-missing",
                body: "x",
            })).rejects.toBeInstanceOf(AnnotationNotFoundError);
            await expect(repository.deleteAnnotation("annotation-missing"))
                .rejects.toBeInstanceOf(AnnotationNotFoundError);
            await expect(repository.createAnnotation({
                targetType: "story",
                targetId: "story-missing",
                body: "x",
            })).rejects.toBeInstanceOf(StoryNotFoundError);

            const events = await repository.events({ afterSequence: 0, limit: 100 });
            expect(events.some((event) => event.type === "annotation.created.v1")).toBe(true);
            expect(events.some((event) => event.type === "annotation.deleted.v1")).toBe(true);
        });
    });

    it("re-points annotations to the canonical Story on merge", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const annotation = await repository.createAnnotation({
                targetType: "story",
                targetId: "story-b",
                body: "归并前写的备注",
            });
            await repository.mergeStories({
                canonicalStoryId: "story-a",
                obsoleteStoryIds: ["story-b"],
            });
            const onCanonical = await repository.listAnnotations({
                targetType: "story",
                targetId: "story-a",
            });
            expect(onCanonical.items.map((item) => item.id)).toEqual([annotation.id]);
            // The alias resolves to canonical on further reads too.
            expect((await repository.listAnnotations({
                targetType: "story",
                targetId: "story-b",
            })).items.map((item) => item.id)).toEqual([annotation.id]);
        });
    });

    it("manages saved views and applies label/topic filters in search", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const created = await repository.createSavedView({
                name: "AI 关注",
                conditions: {
                    text: null,
                    sourceId: null,
                    publishedAfter: null,
                    publishedBefore: null,
                    labelIds: ["label-a"],
                    topicIds: [],
                },
            });
            expect(created.name).toBe("AI 关注");
            expect(created.labelIds).toEqual(["label-a"]);
            expect(created.topicIds).toEqual([]);

            const renamed = await repository.updateSavedView({
                savedViewId: created.id,
                name: "AI 关注（改）",
                conditions: { text: "qwen", labelIds: [], topicIds: [] },
            });
            expect(renamed?.name).toBe("AI 关注（改）");
            expect(renamed?.text).toBe("qwen");
            expect((await repository.listSavedViews()).items).toHaveLength(1);

            // Search filters: a Story carrying the label matches, others do not.
            const label = await repository.createLabel({ name: "关注" });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-a",
            });
            const byLabel = await repository.search({ labelIds: label.id, limit: 20 });
            expect(byLabel.items.map((item) => item.storyId)).toEqual(["story-a"]);

            const topic = await repository.createTopic({
                title: "T",
                purpose: "P",
                scope: null,
                seedStoryId: "story-b",
            });
            const byTopic = await repository.search({
                topicIds: topic!.topic.id,
                limit: 20,
            });
            expect(byTopic.items.map((item) => item.storyId)).toEqual(["story-b"]);

            // A removed membership must not match the topic filter.
            await repository.removeTopicMember({
                topicId: topic!.topic.id,
                storyId: "story-b",
            });
            expect((await repository.search({
                topicIds: topic!.topic.id,
                limit: 20,
            })).items).toHaveLength(0);

            // Multiple ids use any-of semantics.
            expect((await repository.search({
                labelIds: `${label.id},label-missing`,
                limit: 20,
            })).items.map((item) => item.storyId)).toEqual(["story-a"]);

            await repository.deleteSavedView(created.id);
            expect((await repository.listSavedViews()).items).toHaveLength(0);
            await expect(repository.deleteSavedView(created.id))
                .rejects.toBeInstanceOf(SavedViewNotFoundError);
            await expect(repository.updateSavedView({
                savedViewId: "saved-view-missing",
                name: "x",
                conditions: {},
            })).rejects.toBeInstanceOf(SavedViewNotFoundError);
        });
    });

    it("re-runs search from the conditions stored in a saved view", async () => {
        await withRepository("user-organization", async (repository, prisma) => {
            await seedStories(prisma);
            const label = await repository.createLabel({ name: "关注" });
            await repository.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: "story-a",
            });
            const unused = await repository.createLabel({ name: "没人打的标签" });

            // 无条件下三条 seed Story 都命中，下面用视图条件跑出来的子集才有意义。
            expect((await repository.search({ limit: 20 })).items).toHaveLength(3);

            await repository.createSavedView({
                name: "关注视图",
                conditions: { text: null, labelIds: [label.id], topicIds: [] },
            });
            // 套用视图走的是「从库里读回来的视图」这条路，不是创建时的入参。
            const [stored] = (await repository.listSavedViews()).items;
            expect(stored!.labelIds).toEqual([label.id]);
            const applied = await repository.search(searchQueryFromSavedView(stored!));
            expect(applied.items.map((item) => item.storyId)).toEqual(["story-a"]);

            // 同一套映射换成没人命中的条件必须为空，证明上一条断言不是空转。
            await repository.createSavedView({
                name: "空视图",
                conditions: { text: null, labelIds: [unused.id], topicIds: [] },
            });
            const unmatched = (await repository.listSavedViews()).items
                .find((view) => view.name === "空视图")!;
            expect(searchQueryFromSavedView(unmatched).labelIds).toBe(unused.id);
            expect((await repository.search(searchQueryFromSavedView(unmatched))).items)
                .toHaveLength(0);
        });
    });
});

/**
 * 与客户端 `use-feed-workspace.ts` 的 `applySavedView` 同一套映射：视图条件 → search 参数。
 * 两端不一致时「套用视图」会得到与保存时不同的结果集，这条映射必须有下层断言钉住。
 */
function searchQueryFromSavedView(view: SavedView): SearchQuery {
    return {
        text: view.text ?? undefined,
        sourceId: view.sourceId ?? undefined,
        publishedAfter: view.publishedAfter ?? undefined,
        publishedBefore: view.publishedBefore ?? undefined,
        labelIds: view.labelIds.join(",") || undefined,
        topicIds: view.topicIds.join(",") || undefined,
        limit: 20,
    };
}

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
        ["entry-c", "source-b"],
    ] as const) {
        await prisma.entry.create({
            data: {
                id,
                sourceInstanceId: sourceId,
                canonicalExternalId: `external:${id}`,
            },
        });
        await prisma.entryRevision.create({
            data: {
                id: `er-${id}-1`,
                entryId: id,
                revision: 1,
                title: id,
                contentText: `${id} body`,
                contentFingerprint: `fp-${id}`,
            },
        });
        await prisma.story.create({ data: { id: `story-${id.at(-1)}`, kind: "document" } });
        await prisma.storyRevision.create({
            data: {
                id: `rev-${id.at(-1)}-1`,
                storyId: `story-${id.at(-1)}`,
                revision: 1,
                fingerprint: `fp-story-${id.at(-1)}`,
                title: `Story ${id.at(-1)}`,
                summary: null,
            },
        });
        await prisma.story.update({
            where: { id: `story-${id.at(-1)}` },
            data: { currentRevisionId: `rev-${id.at(-1)}-1` },
        });
        await prisma.entry.update({
            where: { id },
            data: { storyId: `story-${id.at(-1)}`, currentRevisionId: `er-${id}-1` },
        });
    }
}
