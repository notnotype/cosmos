import { cp, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { PrismaClient } from "@prisma/client";
import { StoryMergeConflictError, StoryRevisionConflictError, StorySplitConflictError } from "@cosmos/backend";
import { describe, expect, it } from "vitest";

import { PrismaCosmosRepository } from "../../../src/composition/index.js";
import { withRepository, withTestDatabase } from "../../fixtures/storage-index.fixtures.js";

/** Everything before the Story split migration. */
const legacyMigrations = [
    "20260808003247_phase1_foundation",
    "20260808150000_collector_jobs",
    "20260810020829_normalized_content_model",
    "20260813160000_workflow_run_backend",
    "20260814090000_workflow_activity_host",
    "20260815090000_workflow_ingest",
    "20260818000000_workflow_run_source_projection",
    "20260824000000_source_identity_revision",
    "20260824100000_source_activation_result_snapshot",
    "20260907120000_story_revision_versioning",
    "20260907130000_story_merge_alias",
    "20260908000000_topic_domain_v1",
    "20260908120000_entity_relation_v1",
    "20260908140000_user_organization_v1",
    "20260908160000_annotation_v1",
    "20260908180000_saved_view_v1",
    "20260909100000_board_section_block_v1",
    "20260909120000_spotlight_placement_v1",
    "20260909140000_entry_story_evidence_v1",
];

describe("Story split", () => {
    it("keeps a historical shell and moves only the explicitly mapped relations", async () => {
        await withRepositoryFixture(async (repository, prisma) => {
            const shell = await seedShell(repository, prisma);
            const entityA = shell.entities[0]!;
            const entityB = shell.entities[1]!;
            const topicA = shell.topics[0]!;
            const topicB = shell.topics[1]!;

            const split = await repository.splitStory({
                storyId: "story-shell",
                successors: [
                    {
                        title: "事件 A",
                        summary: "A 的摘要",
                        kind: "event",
                        subtype: null,
                        timeRange: {
                            start: {
                                exact: "2026-09-14T00:00:00.000Z",
                                exactPrecision: "second",
                                fallback: null,
                            },
                            end: null,
                        },
                        keyFacts: [{ text: "A 的关键事实", entryId: "entry-a" }],
                        entryIds: ["entry-a"],
                        evidenceEntryIds: ["entry-d"],
                        entityIds: [entityA],
                        topicIds: [topicA],
                    },
                    {
                        title: "事件 B",
                        summary: null,
                        kind: "document",
                        subtype: null,
                        entryIds: ["entry-b"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                ],
                actor: "user",
                reason: "两个事件被错误合并",
            });

            // The command returns the historical shell, not a successor.
            expect(split?.story.id).toBe("story-shell");
            expect(split?.story.status).toBe("split");
            expect(split?.story.replacedBy.map((successor) => successor.title))
                .toEqual(["事件 A", "事件 B"]);
            // entry-c was never assigned, so it stays on the shell as unresolved.
            expect(split?.entries.map((entry) => entry.id)).toEqual(["entry-c"]);
            expect(split?.entry?.id).toBe("entry-c");
            // Unlisted relations stay on the shell.
            expect(split?.entities.map((link) => link.entityId)).toEqual([entityB]);
            expect(split?.topics.map((membership) => membership.topicId)).toEqual([topicB]);
            expect(split?.evidence).toEqual([]);
            // User state is never fanned out (ADR-0012 decision 4).
            expect(split?.favorited).toBe(true);
            expect(split?.labels.map((label) => label.name)).toEqual(["分类 A"]);

            const successorA = await repository.story(split!.story.replacedBy[0]!.storyId);
            expect(successorA?.story).toMatchObject({
                kind: "event",
                title: "事件 A",
                summary: "A 的摘要",
                status: "active",
                replacedBy: [],
                // A split is a human action, so its successors start protected
                // against the automatic projection (ADR-0028).
                producer: "human",
            });
            expect(successorA?.entries.map((entry) => entry.id)).toEqual(["entry-a"]);
            expect(successorA?.evidence.map((item) => item.entryId)).toEqual(["entry-d"]);
            expect(successorA?.entities.map((link) => link.entityId)).toEqual([entityA]);
            expect(successorA?.topics.map((membership) => membership.topicId)).toEqual([topicA]);
            expect(successorA?.favorited).toBe(false);
            expect(successorA?.labels).toEqual([]);
            // Each successor expresses its own representation; the shell's is never
            // copied over (ADR-0021 decision 6).
            expect(successorA?.story.timeRange?.start.exact).toBe("2026-09-14T00:00:00.000Z");
            expect(successorA?.story.keyFacts).toEqual([{ text: "A 的关键事实", entryId: "entry-a" }]);

            const successorB = await repository.story(split!.story.replacedBy[1]!.storyId);
            expect(successorB?.story).toMatchObject({ kind: "document", title: "事件 B", status: "active" });
            expect(successorB?.entries.map((entry) => entry.id)).toEqual(["entry-b"]);
            expect(successorB?.evidence).toEqual([]);
            expect(successorB?.entities).toEqual([]);
            expect(successorB?.topics).toEqual([]);
            expect(successorB?.story.timeRange ?? null).toBeNull();
            expect(successorB?.story.keyFacts ?? []).toEqual([]);

            /*
             * 反向边：后继指回原条。没有它，零成员的历史壳就无处可达——壳没有 entry
             * 投影，因此不出现在任何列表里，而用户状态按 ADR-0020 留在壳上。
             * 这里同时守住「壳自己不再指向别人，后继也不指向后继」。
             */
            expect(successorA?.story.splitFrom).toEqual({
                storyId: "story-shell",
                title: "被错误合并的 Story",
                kind: "event",
            });
            expect(successorB?.story.splitFrom?.storyId).toBe("story-shell");
            expect(split?.story.splitFrom).toBeNull();

            // The split is auditable and the successors got their initial Revision.
            const events = await prisma.domainEvent.findMany({
                where: { type: "story.split.v1" },
            });
            expect(events).toHaveLength(1);
            expect(JSON.parse(events[0]!.payloadJson)).toMatchObject({
                storyId: "story-shell",
                actor: "user",
                reason: "两个事件被错误合并",
                successors: [
                    {
                        storyId: successorA!.story.id,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: ["entry-d"],
                        entityIds: [entityA],
                        topicIds: [topicA],
                    },
                    { storyId: successorB!.story.id, entryIds: ["entry-b"] },
                ],
            });
            expect(await prisma.storyRevision.count({
                where: { storyId: successorA!.story.id },
            })).toBe(1);
        });
    });

    it("rejects mappings that do not describe the shell's current relations", async () => {
        await withRepositoryFixture(async (repository, prisma) => {
            const shell = await seedShell(repository, prisma);
            const entityB = shell.entities[1]!;
            const base = {
                storyId: "story-shell",
                successors: [
                    {
                        title: "A",
                        summary: null,
                        kind: "event" as const,
                        subtype: null,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: [] as string[],
                        entityIds: [] as string[],
                        topicIds: [] as string[],
                    },
                    {
                        title: "B",
                        summary: null,
                        kind: "event" as const,
                        subtype: null,
                        entryIds: ["entry-b"],
                        evidenceEntryIds: [] as string[],
                        entityIds: [] as string[],
                        topicIds: [] as string[],
                    },
                ],
            };

            await expect(repository.splitStory({
                ...base,
                successors: [{ ...base.successors[0]!, entryIds: ["entry-unknown"] }, base.successors[1]!],
            })).rejects.toThrow(StorySplitConflictError);
            await expect(repository.splitStory({
                ...base,
                successors: [{ ...base.successors[0]!, entryIds: ["entry-a"] }, { ...base.successors[1]!, entryIds: ["entry-a"] }],
            })).rejects.toThrow(StorySplitConflictError);
            await expect(repository.splitStory({
                ...base,
                successors: [
                    { ...base.successors[0]!, entryIds: ["entry-a"], evidenceEntryIds: ["entry-a"] },
                    base.successors[1]!,
                ],
            })).rejects.toThrow(StorySplitConflictError);
            await expect(repository.splitStory({
                ...base,
                successors: [
                    { ...base.successors[0]!, entityIds: ["entity-unknown"] },
                    base.successors[1]!,
                ],
            })).rejects.toThrow(StorySplitConflictError);
            await expect(repository.splitStory({
                ...base,
                successors: [
                    { ...base.successors[0]!, topicIds: ["topic-unknown"] },
                    base.successors[1]!,
                ],
            })).rejects.toThrow(StorySplitConflictError);
            await expect(repository.splitStory({
                ...base,
                successors: [{ ...base.successors[0]!, entityIds: [entityB] }],
            })).rejects.toThrow();

            // None of the rejected commands changed anything.
            expect(await prisma.storyReplacement.count()).toBe(0);
            expect((await repository.story("story-shell"))?.story.status).toBe("active");
        });
    });

    it("treats a shell as history: no merge, no revision update, no second split", async () => {
        await withRepositoryFixture(async (repository, prisma) => {
            const shell = await seedShell(repository, prisma);
            const split = await repository.splitStory({
                storyId: "story-shell",
                successors: [
                    {
                        title: "事件 A",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                    {
                        title: "事件 B",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-b"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                ],
            });
            const successorA = split!.story.replacedBy[0]!.storyId;

            await expect(repository.mergeStories({
                canonicalStoryId: "story-shell",
                obsoleteStoryIds: [successorA],
            })).rejects.toThrow(StoryMergeConflictError);
            await expect(repository.mergeStories({
                canonicalStoryId: successorA,
                obsoleteStoryIds: ["story-shell"],
            })).rejects.toThrow(StoryMergeConflictError);
            await expect(repository.updateStoryRevision({
                storyId: "story-shell",
                baseRevisionId: split!.story.revisionId,
                title: "改写历史",
                summary: null,
                kind: "event",
                subtype: null,
            })).rejects.toThrow(StoryRevisionConflictError);
            await expect(repository.splitStory({
                storyId: "story-shell",
                successors: [
                    {
                        title: "再拆",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-c"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                    {
                        title: "再拆 2",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-c"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                ],
            })).rejects.toThrow(StorySplitConflictError);

            // A successor is an ordinary Story. It has a single member here, so
            // it cannot be split further: every successor needs at least one
            // member and the member cannot be assigned twice.
            await expect(repository.splitStory({
                storyId: successorA,
                successors: [
                    {
                        title: "A 的子事件 1",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                    {
                        title: "A 的子事件 2",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                ],
            })).rejects.toThrow(StorySplitConflictError);
        });
    });

    it("reads a shell with no member left and upgrades a pre-split database", async () => {
        await withTestDatabase("story-split-legacy", async (database) => {
            const prismaSource = resolve(process.cwd(), "apps/backend/prisma");
            const oldPrismaRoot = join(database.root, "old-prisma");
            const oldMigrationsRoot = join(oldPrismaRoot, "migrations");
            await mkdir(oldMigrationsRoot, { recursive: true });
            await cp(join(prismaSource, "schema.prisma"), join(oldPrismaRoot, "schema.prisma"));
            await cp(
                join(prismaSource, "migrations", "migration_lock.toml"),
                join(oldMigrationsRoot, "migration_lock.toml"),
            );
            for (const migration of legacyMigrations) {
                await cp(
                    join(prismaSource, "migrations", migration),
                    join(oldMigrationsRoot, migration),
                    { recursive: true },
                );
            }
            database.deploy(join(oldPrismaRoot, "schema.prisma"));

            const oldClient = database.openClient();
            await oldClient.$executeRawUnsafe(`
                INSERT INTO "SourceInstance" ("id", "name", "kind", "sourceDefinitionRef", "operationId", "configJson", "enabled", "revision", "createdAt", "updatedAt")
                VALUES ('source-a', 'source-a', 'rss', 'source.rss@1', 'fetch', '{}', 1, 1, '2026-09-09T00:00:00.000Z', '2026-09-09T00:00:00.000Z')
            `);
            await oldClient.$executeRawUnsafe(`
                INSERT INTO "Story" ("id", "kind", "subtype", "createdAt", "updatedAt") VALUES
                    ('story-shell', 'event', NULL, '2026-09-09T00:00:00.000Z', '2026-09-09T00:00:00.000Z'),
                    ('story-other', 'event', NULL, '2026-09-09T00:00:00.000Z', '2026-09-09T00:00:00.000Z')
            `);
            await oldClient.$executeRawUnsafe(`
                INSERT INTO "StoryRevision" ("id", "storyId", "revision", "fingerprint", "title", "summary", "createdAt") VALUES
                    ('rev-shell-1', 'story-shell', 1, 'fp-shell', '被错误合并的 Story', NULL, '2026-09-09T00:00:00.000Z'),
                    ('rev-other-1', 'story-other', 1, 'fp-other', '另一个 Story', NULL, '2026-09-09T00:00:00.000Z')
            `);
            await oldClient.$executeRawUnsafe(`
                UPDATE "Story" SET "currentRevisionId" = 'rev-shell-1' WHERE "id" = 'story-shell';
                UPDATE "Story" SET "currentRevisionId" = 'rev-other-1' WHERE "id" = 'story-other';
            `);
            for (const [entryId, revisionId] of [["entry-a", "er-a-1"], ["entry-b", "er-b-1"]] as const) {
                await oldClient.$executeRawUnsafe(`
                    INSERT INTO "Entry" ("id", "sourceInstanceId", "canonicalExternalId", "storyId", "createdAt", "updatedAt")
                    VALUES ('${entryId}', 'source-a', 'external:${entryId}', 'story-shell', '2026-09-09T00:00:00.000Z', '2026-09-09T00:00:00.000Z')
                `);
                await oldClient.$executeRawUnsafe(`
                    INSERT INTO "EntryRevision" ("id", "entryId", "revision", "title", "contentText", "contentFingerprint", "contentKind", "createdAt")
                    VALUES ('${revisionId}', '${entryId}', 1, '${entryId}', 'body', 'fp-${entryId}', 'article', '2026-09-09T00:00:00.000Z')
                `);
                await oldClient.$executeRawUnsafe(`
                    UPDATE "Entry" SET "currentRevisionId" = '${revisionId}' WHERE "id" = '${entryId}';
                `);
            }
            await oldClient.$disconnect();

            database.deploy();
            const prisma = database.openClient();
            const repository = new PrismaCosmosRepository({ dataRoot: database.root, prisma });
            await repository.initialize();

            expect((await repository.story("story-shell"))?.story.status).toBe("active");

            const split = await repository.splitStory({
                storyId: "story-shell",
                successors: [
                    {
                        title: "事件 A",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-a"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                    {
                        title: "事件 B",
                        summary: null,
                        kind: "event",
                        subtype: null,
                        entryIds: ["entry-b"],
                        evidenceEntryIds: [],
                        entityIds: [],
                        topicIds: [],
                    },
                ],
            });
            // Every member moved, so the shell has no representative entry and
            // stays readable through its current Revision (ADR-0012 decision 2).
            expect(split?.story.status).toBe("split");
            expect(split?.entry).toBeNull();
            expect(split?.entries).toEqual([]);
            expect(split?.story.replacedBy).toHaveLength(2);
            expect(await prisma.storyReplacement.count()).toBe(2);

            /*
             * 零成员壳正是回链存在的理由：它没有 entry 投影，因此不出现在信息库或看板里，
             * 而 ADR-0020 把批注、标签、收藏留在壳上。旧库升级路径也必须能走通这条反向边，
             * 否则升级后拆出来的后继会指向一个用户永远找不到的壳。
             */
            for (const successor of split!.story.replacedBy) {
                const detail = await repository.story(successor.storyId);
                expect(detail?.story.splitFrom?.storyId).toBe("story-shell");
            }
        });
    });
});

/** 本文件的场景包装：共享生命周期之上把用例正文交回给调用点。 */
async function withRepositoryFixture(
    body: (repository: PrismaCosmosRepository, prisma: PrismaClient) => Promise<void>,
): Promise<void> {
    await withRepository("story-split", body);
}

/** A shell with two mapped members plus unlisted evidence/entities/topics. */
async function seedShell(
    repository: PrismaCosmosRepository,
    prisma: PrismaClient,
): Promise<{
    entities: [string, string];
    topics: [string, string];
}> {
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
    for (const [storyId, title] of [
        ["story-shell", "被错误合并的 Story"],
        ["story-other", "另一个 Story"],
    ] as const) {
        await prisma.story.create({ data: { id: storyId, kind: "event" } });
        await prisma.storyRevision.create({
            data: {
                id: `rev-${storyId}`,
                storyId,
                revision: 1,
                fingerprint: `fp-${storyId}`,
                title,
                summary: null,
            },
        });
        await prisma.story.update({
            where: { id: storyId },
            data: { currentRevisionId: `rev-${storyId}` },
        });
    }
    for (const [entryId, storyId] of [
        ["entry-a", "story-shell"],
        ["entry-b", "story-shell"],
        ["entry-c", "story-shell"],
        ["entry-d", "story-other"],
    ] as const) {
        await prisma.entry.create({
            data: {
                id: entryId,
                sourceInstanceId: "source-a",
                canonicalExternalId: `external:${entryId}`,
            },
        });
        await prisma.entryRevision.create({
            data: {
                id: `er-${entryId}`,
                entryId,
                revision: 1,
                title: entryId,
                contentText: `${entryId} body`,
                contentFingerprint: `fp-${entryId}`,
            },
        });
        await prisma.entry.update({
            where: { id: entryId },
            data: { storyId, currentRevisionId: `er-${entryId}` },
        });
    }

    // entry-d is a non-member of the shell, so the link is not a self-link.
    await repository.linkEntryStory({
        entryId: "entry-d",
        storyId: "story-shell",
        relationType: "evidence_for",
        reason: "背景",
    });
    const entityA = (await repository.createEntity({ name: "Entity A", type: "person" }))!.entity;
    const entityB = (await repository.createEntity({ name: "Entity B", type: "organization" }))!.entity;
    await repository.linkStoryEntity({ storyId: "story-shell", entityId: entityA.id });
    await repository.linkStoryEntity({ storyId: "story-shell", entityId: entityB.id });
    const topicA = (await repository.createTopic({
        title: "Topic A",
        purpose: "Purpose A",
        scope: null,
    }))!.topic;
    const topicB = (await repository.createTopic({
        title: "Topic B",
        purpose: "Purpose B",
        scope: null,
    }))!.topic;
    await repository.addTopicMember({ topicId: topicA.id, storyId: "story-shell", role: "core" });
    await repository.addTopicMember({ topicId: topicB.id, storyId: "story-shell", role: "update" });
    const label = await repository.createLabel({ name: "分类 A" });
    await repository.attachLabel({ labelId: label.id, targetType: "story", targetId: "story-shell" });
    await repository.setFavorite({ targetType: "story", targetId: "story-shell" });
    return { entities: [entityA.id, entityB.id], topics: [topicA.id, topicB.id] };
}
