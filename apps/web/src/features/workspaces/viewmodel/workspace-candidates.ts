import type {
    HttpCosmosClient,
    WorkspaceBindingTargetType,
} from "@cosmos/api-views";

export type WorkspaceCandidateClient = Pick<
    HttpCosmosClient,
    "listTopics" | "feed" | "search" | "listSavedViews"
>;

export type WorkspaceBindingCandidate = {
    targetType: WorkspaceBindingTargetType;
    targetId: string;
    title: string;
    subtitle: string | null;
};

function matchesQuery(text: string | null | undefined, needle: string): boolean {
    if (!needle) return true;
    return (text ?? "").toLowerCase().includes(needle);
}

export async function searchWorkspaceBindingCandidates(
    api: WorkspaceCandidateClient,
    rawQuery: string,
): Promise<WorkspaceBindingCandidate[]> {
    const trimmed = rawQuery.trim();
    const needle = trimmed.toLowerCase();

    const [topicsResult, feedResult, storiesResult, savedViewsResult] = await Promise.allSettled([
        api.listTopics({ limit: 50 }),
        api.feed({ limit: 50 }),
        api.search({ text: trimmed || undefined, limit: 30 }),
        api.listSavedViews(),
    ]);

    const results: WorkspaceBindingCandidate[] = [];

    if (topicsResult.status === "fulfilled") {
        for (const topic of topicsResult.value.items) {
            if (matchesQuery(topic.title, needle) || matchesQuery(topic.purpose, needle)) {
                results.push({
                    targetType: "topic",
                    targetId: topic.id,
                    title: topic.title,
                    subtitle: topic.purpose || null,
                });
            }
        }
    }

    const seenStories = new Set<string>();
    if (feedResult.status === "fulfilled") {
        for (const item of feedResult.value.items) {
            if (seenStories.has(item.storyId)) continue;
            if (matchesQuery(item.title, needle) || matchesQuery(item.summary, needle) || matchesQuery(item.sourceName, needle)) {
                seenStories.add(item.storyId);
                results.push({
                    targetType: "story",
                    targetId: item.storyId,
                    title: item.title,
                    subtitle: item.sourceName || null,
                });
            }
        }
    }

    if (storiesResult.status === "fulfilled") {
        for (const item of storiesResult.value.items) {
            if (seenStories.has(item.storyId)) continue;
            seenStories.add(item.storyId);
            results.push({
                targetType: "story",
                targetId: item.storyId,
                title: item.title,
                subtitle: item.sourceName || null,
            });
        }
    }

    if (savedViewsResult.status === "fulfilled") {
        for (const view of savedViewsResult.value.items) {
            if (matchesQuery(view.name, needle) || matchesQuery(view.text, needle)) {
                results.push({
                    targetType: "saved_view",
                    targetId: view.id,
                    title: view.name,
                    subtitle: view.text,
                });
            }
        }
    }

    return results;
}
