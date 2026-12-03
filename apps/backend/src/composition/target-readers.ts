import type { UserDataExportTarget } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    EntryNotFoundError,
    StoryNotFoundError,
    TopicNotFoundError,
    type FavoriteTargetType,
    type TargetType,
} from "../shared/primitives/index.js";
import type { BoardTargetReaderPort } from "../modules/board/index.js";
import type { OrganizeTargetReaderPort } from "../modules/organize/index.js";
import type { ExportTargetRef } from "../modules/system/index.js";

/**
 * 组合根内实现的只读多态目标查询聚合器：
 * 供 `board`、`organize`、`system` 经端口注入使用，消除它们对 `story`/`topics`/`content` 的编译依赖。
 */
export function createCompositionTargetReaders(deps: {
    prisma: PrismaClient;
    resolveCanonicalStoryId: (storyId: string) => Promise<string | null>;
    resolveCanonicalTopicId: (topicId: string) => Promise<string | null>;
}): {
    boardTargetReader: BoardTargetReaderPort;
    organizeTargetReader: OrganizeTargetReaderPort;
    resolveExportTargets: (refs: readonly ExportTargetRef[]) => Promise<UserDataExportTarget[]>;
} {
    const { prisma, resolveCanonicalStoryId, resolveCanonicalTopicId } = deps;

    async function resolveArtifactTarget(
        artifactId: string,
    ): Promise<{ artifactId: string; storyId: string; title: string | null } | null> {
        const artifact = await prisma.artifact.findUnique({
            where: { id: artifactId },
            select: {
                id: true,
                storyId: true,
                revisions: {
                    orderBy: { revision: "desc" },
                    take: 1,
                    select: { headline: true },
                },
                story: {
                    select: {
                        currentRevision: { select: { title: true } },
                    },
                },
            },
        });
        if (!artifact) {
            return null;
        }
        return {
            artifactId: artifact.id,
            storyId: artifact.storyId,
            title: artifact.revisions[0]?.headline ?? artifact.story?.currentRevision?.title ?? null,
        };
    }

    async function loadArtifactSpotlightMetadata(
        artifactIds: readonly string[],
    ): Promise<Map<string, { title: string | null; storyId: string }>> {
        const uniqueIds = [...new Set(artifactIds)];
        if (uniqueIds.length === 0) {
            return new Map();
        }
        const artifacts = await prisma.artifact.findMany({
            where: { id: { in: uniqueIds } },
            select: {
                id: true,
                storyId: true,
                revisions: {
                    orderBy: { revision: "desc" },
                    take: 1,
                    select: { headline: true },
                },
                story: {
                    select: {
                        currentRevision: { select: { title: true } },
                    },
                },
            },
        });
        return new Map(
            artifacts.map((artifact) => [
                artifact.id,
                {
                    title: artifact.revisions[0]?.headline ?? artifact.story?.currentRevision?.title ?? null,
                    storyId: artifact.storyId,
                },
            ]),
        );
    }
    async function resolveWorkspaceTarget(
        workspaceId: string,
    ): Promise<{ workspaceId: string; title: string } | null> {
        const workspace = await prisma.workspace.findFirst({
            where: { id: workspaceId, deletedAt: null },
            select: { id: true, title: true },
        });
        if (!workspace) {
            return null;
        }
        return {
            workspaceId: workspace.id,
            title: workspace.title,
        };
    }

    async function loadWorkspaceSpotlightMetadata(
        workspaceIds: readonly string[],
    ): Promise<Map<string, { title: string }>> {
        const uniqueIds = [...new Set(workspaceIds)];
        if (uniqueIds.length === 0) {
            return new Map();
        }
        const workspaces = await prisma.workspace.findMany({
            where: { id: { in: uniqueIds }, deletedAt: null },
            select: { id: true, title: true },
        });
        return new Map(workspaces.map((workspace) => [workspace.id, { title: workspace.title }]));
    }


    async function loadSpotlightTargetTitle(targetType: string, targetId: string): Promise<string | null> {
        if (targetType === "story") {
            const story = await prisma.story.findUnique({
                where: { id: targetId },
                include: { currentRevision: { select: { title: true } } },
            });
            return story?.currentRevision?.title ?? null;
        }
        if (targetType === "topic") {
            const topic = await prisma.topic.findUnique({
                where: { id: targetId },
                include: { currentRevision: { select: { title: true } } },
            });
            return topic?.currentRevision?.title ?? null;
        }
        if (targetType === "artifact") {
            const resolved = await resolveArtifactTarget(targetId);
            return resolved?.title ?? null;
        }
        if (targetType === "workspace") {
            const resolved = await resolveWorkspaceTarget(targetId);
            return resolved?.title ?? null;
        }
        return null;
    }

    async function resolveTargetId(
        targetType: TargetType | FavoriteTargetType,
        targetId: string,
    ): Promise<string> {
        switch (targetType) {
            case "story": {
                const canonical = await resolveCanonicalStoryId(targetId);
                if (!canonical) throw new StoryNotFoundError(targetId);
                return canonical;
            }
            case "entry": {
                const entry = await prisma.entry.findUnique({
                    where: { id: targetId },
                    select: { id: true },
                });
                if (!entry) throw new EntryNotFoundError(targetId);
                return targetId;
            }
            case "topic": {
                const topic = await prisma.topic.findUnique({
                    where: { id: targetId },
                    select: { id: true },
                });
                if (!topic) throw new TopicNotFoundError(targetId);
                return targetId;
            }
        }
        throw new Error(`Unknown target type: ${String(targetType)}`);
    }

    async function resolveTargetTitles(
        rows: readonly { targetType: string; targetId: string }[],
    ): Promise<Map<string, string | null>> {
        const idsOf = (targetType: string): string[] => [
            ...new Set(rows.filter((row) => row.targetType === targetType).map((row) => row.targetId)),
        ];
        const storyIds = idsOf("story");
        const entryIds = idsOf("entry");
        const topicIds = idsOf("topic");
        const [stories, entries, topics] = await Promise.all([
            storyIds.length === 0
                ? Promise.resolve([])
                : prisma.story.findMany({
                    where: { id: { in: storyIds } },
                    select: { id: true, currentRevision: { select: { title: true } } },
                }),
            entryIds.length === 0
                ? Promise.resolve([])
                : prisma.entry.findMany({
                    where: { id: { in: entryIds } },
                    select: { id: true, currentRevision: { select: { title: true } } },
                }),
            topicIds.length === 0
                ? Promise.resolve([])
                : prisma.topic.findMany({
                    where: { id: { in: topicIds } },
                    select: { id: true, currentRevision: { select: { title: true } } },
                }),
        ]);
        return new Map<string, string | null>([
            ...stories.map((row): [string, string | null] => [`story:${row.id}`, row.currentRevision?.title ?? null]),
            ...entries.map((row): [string, string | null] => [`entry:${row.id}`, row.currentRevision?.title ?? null]),
            ...topics.map((row): [string, string | null] => [`topic:${row.id}`, row.currentRevision?.title ?? null]),
        ]);
    }

    async function resolveExportTargets(
        refs: readonly ExportTargetRef[],
    ): Promise<UserDataExportTarget[]> {
        const unique = new Map<string, ExportTargetRef>();
        for (const ref of refs) {
            unique.set(`${ref.targetType}:${ref.targetId}`, ref);
        }
        const idsOf = (targetType: string): string[] => [...unique.values()]
            .filter((ref) => ref.targetType === targetType)
            .map((ref) => ref.targetId);

        const [stories, entries, topics, artifactMetadata, workspaceMetadata] = await Promise.all([
            prisma.story.findMany({
                where: { id: { in: idsOf("story") } },
                select: { id: true, currentRevision: { select: { title: true } } },
            }),
            prisma.entry.findMany({
                where: { id: { in: idsOf("entry") } },
                select: { id: true, currentRevision: { select: { title: true, webUrl: true } } },
            }),
            prisma.topic.findMany({
                where: { id: { in: idsOf("topic") } },
                select: { id: true, currentRevision: { select: { title: true } } },
            }),
            loadArtifactSpotlightMetadata(idsOf("artifact")),
            loadWorkspaceSpotlightMetadata(idsOf("workspace")),
        ]);
        const storyTitles = new Map(stories.map((row) => [row.id, row.currentRevision?.title ?? null]));
        const entryInfo = new Map(entries.map((row) => [
            row.id,
            { title: row.currentRevision?.title ?? null, webUrl: row.currentRevision?.webUrl ?? null },
        ]));
        const topicTitles = new Map(topics.map((row) => [row.id, row.currentRevision?.title ?? null]));

        return [...unique.values()]
            .map((ref): UserDataExportTarget => {
                if (ref.targetType === "story") {
                    return { targetType: "story", targetId: ref.targetId, title: storyTitles.get(ref.targetId) ?? null, webUrl: null };
                }
                if (ref.targetType === "entry") {
                    const info = entryInfo.get(ref.targetId);
                    return { targetType: "entry", targetId: ref.targetId, title: info?.title ?? null, webUrl: info?.webUrl ?? null };
                }
                if (ref.targetType === "artifact") {
                    return {
                        targetType: "artifact",
                        targetId: ref.targetId,
                        title: artifactMetadata.get(ref.targetId)?.title ?? null,
                        webUrl: null,
                    };
                }
                if (ref.targetType === "workspace") {
                    return {
                        targetType: "workspace",
                        targetId: ref.targetId,
                        title: workspaceMetadata.get(ref.targetId)?.title ?? null,
                        webUrl: null,
                    };
                }
                return { targetType: "topic", targetId: ref.targetId, title: topicTitles.get(ref.targetId) ?? null, webUrl: null };
            })
            .sort((left, right) => `${left.targetType}:${left.targetId}`.localeCompare(`${right.targetType}:${right.targetId}`));
    }
    async function resolveStoryCurrentRevisionId(
        storyId: string,
    ): Promise<{ storyId: string; currentRevisionId: string | null } | null> {
        const canonical = await resolveCanonicalStoryId(storyId);
        if (!canonical) {
            return null;
        }
        const story = await prisma.story.findUnique({
            where: { id: canonical },
            select: { id: true, currentRevisionId: true },
        });
        if (!story) {
            return null;
        }
        return {
            storyId: story.id,
            currentRevisionId: story.currentRevisionId,
        };
    }

    async function resolveStoryCurrentRevisionIds(
        storyIds: readonly string[],
    ): Promise<Map<string, { storyId: string; currentRevisionId: string | null }>> {
        const uniqueInputIds = [...new Set(storyIds)];
        if (uniqueInputIds.length === 0) {
            return new Map();
        }
        const canonicalEntries = await Promise.all(
            uniqueInputIds.map(async (inputId) => [inputId, await resolveCanonicalStoryId(inputId)] as const),
        );
        const canonicalIds = [
            ...new Set(canonicalEntries.flatMap(([, canonicalId]) => (canonicalId ? [canonicalId] : []))),
        ];
        if (canonicalIds.length === 0) {
            return new Map();
        }
        const stories = await prisma.story.findMany({
            where: { id: { in: canonicalIds } },
            select: { id: true, currentRevisionId: true },
        });
        const storyById = new Map(stories.map((story) => [story.id, story]));
        const result = new Map<string, { storyId: string; currentRevisionId: string | null }>();
        for (const [inputId, canonicalId] of canonicalEntries) {
            if (!canonicalId) {
                continue;
            }
            const story = storyById.get(canonicalId);
            if (!story) {
                continue;
            }
            result.set(inputId, {
                storyId: story.id,
                currentRevisionId: story.currentRevisionId,
            });
        }
        return result;
    }


    return {
        boardTargetReader: {
            resolveCanonicalStoryId,
            resolveCanonicalTopicId,
            loadSpotlightTargetTitle,
            resolveArtifactTarget,
            loadArtifactSpotlightMetadata,
            resolveWorkspaceTarget,
            loadWorkspaceSpotlightMetadata,
        },
        organizeTargetReader: {
            resolveCanonicalStoryId,
            resolveStoryCurrentRevisionId,
            resolveStoryCurrentRevisionIds,
            resolveTargetId,
            resolveTargetTitles,
        },
        resolveExportTargets,
    };
}
