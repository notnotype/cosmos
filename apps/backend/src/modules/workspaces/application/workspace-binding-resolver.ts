import type { WorkspaceBindingTargetType } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    SavedViewNotFoundError,
    StoryNotFoundError,
    TopicNotFoundError,
} from "../../../shared/primitives/index.js";
import type { PrismaSearchAdapter } from "../../content/index.js";
import { toSavedView } from "../../organize/index.js";
import type { PrismaStoryReadAdapter } from "../../story/index.js";
import type { PrismaTopicsAdapter } from "../../topics/index.js";
import type {
    WorkspaceBindingDisplayMeta,
    WorkspaceBindingTargetResolverPort,
    WorkspaceStoryReaderPort,
} from "../ports/workspaces-store.port.js";

export interface WorkspaceBindingTargetResolverDeps {
    prisma: PrismaClient;
    storyRead: Pick<PrismaStoryReadAdapter, "resolveCanonicalStoryId" | "isStoryShell">;
    topics: Pick<PrismaTopicsAdapter, "resolveCanonicalTopicId">;
    contentSearch: Pick<PrismaSearchAdapter, "search">;
}

function bindingKey(targetType: WorkspaceBindingTargetType, targetId: string): string {
    return `${targetType}:${targetId}`;
}

export function createWorkspaceBindingTargetResolver(
    deps: WorkspaceBindingTargetResolverDeps,
): WorkspaceBindingTargetResolverPort {
    const resolveCanonicalStory = async (storyId: string): Promise<string | null> => {
        const canonicalId = await deps.storyRead.resolveCanonicalStoryId(storyId);
        if (!canonicalId) {
            return null;
        }
        if (await deps.storyRead.isStoryShell(canonicalId)) {
            return null;
        }
        return canonicalId;
    };

    const resolveCanonicalTopic = async (topicId: string): Promise<string | null> => {
        const canonicalId = await deps.topics.resolveCanonicalTopicId(topicId);
        if (!canonicalId) {
            return null;
        }
        const topic = await deps.prisma.topic.findUnique({
            where: { id: canonicalId },
            select: { id: true },
        });
        return topic?.id ?? null;
    };

    return {
        async resolveCanonicalTarget(targetType, targetId) {
            if (targetType === "story") {
                const canonicalId = await resolveCanonicalStory(targetId);
                if (!canonicalId) {
                    throw new StoryNotFoundError(targetId);
                }
                return canonicalId;
            }
            if (targetType === "topic") {
                const canonicalId = await resolveCanonicalTopic(targetId);
                if (!canonicalId) {
                    throw new TopicNotFoundError(targetId);
                }
                return canonicalId;
            }
            const savedView = await deps.prisma.savedView.findUnique({
                where: { id: targetId },
                select: { id: true },
            });
            if (!savedView) {
                throw new SavedViewNotFoundError(targetId);
            }
            return savedView.id;
        },

        async resolveBindingDisplayMetadata(bindings) {
            const metadata = new Map<string, WorkspaceBindingDisplayMeta>();
            if (bindings.length === 0) {
                return metadata;
            }
            const storyIds = bindings
                .filter((binding) => binding.targetType === "story")
                .map((binding) => binding.targetId);
            const topicIds = bindings
                .filter((binding) => binding.targetType === "topic")
                .map((binding) => binding.targetId);
            const savedViewIds = bindings
                .filter((binding) => binding.targetType === "saved_view")
                .map((binding) => binding.targetId);

            await Promise.all([
                ...storyIds.map(async (targetId) => {
                    const canonicalId = await resolveCanonicalStory(targetId);
                    if (!canonicalId) {
                        metadata.set(bindingKey("story", targetId), { title: null, available: false });
                        return;
                    }
                    const story = await deps.prisma.story.findUnique({
                        where: { id: canonicalId },
                        select: { currentRevision: { select: { title: true } } },
                    });
                    metadata.set(bindingKey("story", targetId), {
                        title: story?.currentRevision?.title ?? null,
                        available: Boolean(story),
                    });
                }),
                ...topicIds.map(async (targetId) => {
                    const canonicalId = await resolveCanonicalTopic(targetId);
                    if (!canonicalId) {
                        metadata.set(bindingKey("topic", targetId), { title: null, available: false });
                        return;
                    }
                    const topic = await deps.prisma.topic.findUnique({
                        where: { id: canonicalId },
                        select: { currentRevision: { select: { title: true } } },
                    });
                    metadata.set(bindingKey("topic", targetId), {
                        title: topic?.currentRevision?.title ?? null,
                        available: Boolean(topic),
                    });
                }),
                (async () => {
                    if (savedViewIds.length === 0) {
                        return;
                    }
                    const rows = await deps.prisma.savedView.findMany({
                        where: { id: { in: savedViewIds } },
                        select: { id: true, name: true },
                    });
                    const byId = new Map(rows.map((row) => [row.id, row.name]));
                    for (const targetId of savedViewIds) {
                        const name = byId.get(targetId);
                        metadata.set(bindingKey("saved_view", targetId), {
                            title: name ?? null,
                            available: name !== undefined,
                        });
                    }
                })(),
            ]);

            return metadata;
        },

        async expandBindingStoryIds(bindings, limit) {
            const ordered = [...bindings].sort(
                (left, right) => Number(right.isPrimaryAnchor) - Number(left.isPrimaryAnchor),
            );
            const seen = new Set<string>();
            const expanded: string[] = [];
            const pushStory = (storyId: string) => {
                if (!seen.has(storyId)) {
                    seen.add(storyId);
                    expanded.push(storyId);
                }
            };

            for (const binding of ordered) {
                if (binding.targetType === "story") {
                    const canonicalId = await resolveCanonicalStory(binding.targetId);
                    if (canonicalId) {
                        pushStory(canonicalId);
                    }
                    continue;
                }
                if (binding.targetType === "topic") {
                    const canonicalTopicId = await resolveCanonicalTopic(binding.targetId);
                    if (!canonicalTopicId) {
                        continue;
                    }
                    const memberships = await deps.prisma.topicMembership.findMany({
                        where: {
                            topicId: canonicalTopicId,
                            currentRevision: { is: { tombstone: false } },
                        },
                        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
                        select: {
                            storyId: true,
                            story: { select: { successors: { take: 1, select: { id: true } } } },
                        },
                        take: Math.max(limit * 2, limit),
                    });
                    let addedFromTopic = 0;
                    for (const membership of memberships) {
                        if (addedFromTopic >= limit) {
                            break;
                        }
                        if (membership.story.successors.length > 0) {
                            continue;
                        }
                        const canonicalStoryId = await resolveCanonicalStory(membership.storyId);
                        if (!canonicalStoryId) {
                            continue;
                        }
                        addedFromTopic += 1;
                        pushStory(canonicalStoryId);
                    }
                    continue;
                }

                const savedViewRow = await deps.prisma.savedView.findUnique({
                    where: { id: binding.targetId },
                });
                if (!savedViewRow) {
                    continue;
                }
                const view = toSavedView(savedViewRow);
                const page = await deps.contentSearch.search({
                    text: view.text ?? undefined,
                    sourceId: view.sourceId ?? undefined,
                    publishedAfter: view.publishedAfter ?? undefined,
                    publishedBefore: view.publishedBefore ?? undefined,
                    labelIds: view.labelIds.length > 0 ? view.labelIds.join(",") : undefined,
                    topicIds: view.topicIds.length > 0 ? view.topicIds.join(",") : undefined,
                    readStatus: view.readStatus ?? undefined,
                    limit: Math.min(100, Math.max(limit, 1)),
                });
                let addedFromView = 0;
                const viewSeen = new Set<string>();
                for (const item of page.items) {
                    if (addedFromView >= limit) {
                        break;
                    }
                    const canonicalStoryId = await resolveCanonicalStory(item.storyId);
                    if (!canonicalStoryId || viewSeen.has(canonicalStoryId)) {
                        continue;
                    }
                    viewSeen.add(canonicalStoryId);
                    addedFromView += 1;
                    pushStory(canonicalStoryId);
                }
            }

            return expanded;
        },
    };
}

export function createWorkspaceStoryReader(
    storyRead: Pick<PrismaStoryReadAdapter, "story">,
): WorkspaceStoryReaderPort {
    return {
        async readStory(storyId) {
            const detail = await storyRead.story(storyId);
            if (!detail || detail.story.replacedBy.length > 0) {
                return null;
            }
            return {
                storyId: detail.story.id,
                storyRevisionId: detail.story.revisionId,
                title: detail.story.title,
                sources: detail.entries.flatMap((entry) =>
                    entry.currentRevisionId
                        ? [{ entryId: entry.id, entryRevisionId: entry.currentRevisionId }]
                        : [],
                ),
            };
        },
    };
}
