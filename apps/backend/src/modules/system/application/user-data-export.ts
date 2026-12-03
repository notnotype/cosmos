import type { UserDataExport } from "@cosmos/api-views";
import type { UserDataExportReaderPort } from "../ports/system-readers.port.js";

function byId(left: { id: string }, right: { id: string }): number {
    return left.id.localeCompare(right.id);
}

/**
 * 用户数据导出（LIB-008 / OPS-004）。
 * 通过组合根注入的只读聚合端口读取各模块公开投影，不让 system 反向依赖业务模块。
 */
export class UserDataExportService {
    constructor(private readonly reader: UserDataExportReaderPort) {}

    async exportUserData(): Promise<UserDataExport> {
        const [labels, collections, favorites, savedViews, boards, annotations, spotlight, readStates] =
            await Promise.all([
                this.reader.listLabels(),
                this.reader.listCollections(),
                this.reader.listFavorites(),
                this.reader.listSavedViews(),
                this.reader.listBoards(),
                this.reader.listAllAnnotations(),
                this.reader.listSpotlightPlacements(),
                this.reader.listAllReadStates(),
            ]);

        const labelDetails = (
            await Promise.all(labels.items.map((item) => this.reader.getLabel(item.id)))
        ).flatMap((detail) => (detail === null ? [] : [detail]));
        const collectionDetails = (
            await Promise.all(collections.items.map((item) => this.reader.getCollection(item.id)))
        ).flatMap((detail) => (detail === null ? [] : [detail]));
        const boardDetails = (
            await Promise.all(boards.items.map((item) => this.reader.getBoard(item.id)))
        ).flatMap((detail) => (detail === null ? [] : [detail]));

        const targets = await this.reader.resolveExportTargets([
            ...labelDetails.flatMap((label) => [
                ...label.assignedStories.map((story) => ({ targetType: "story", targetId: story.id })),
                ...label.assignedEntries.map((entry) => ({ targetType: "entry", targetId: entry.id })),
                ...label.assignedTopics.map((topic) => ({ targetType: "topic", targetId: topic.id })),
            ]),
            ...collectionDetails.flatMap((collection) => collection.stories.map((story) => ({
                targetType: "story",
                targetId: story.storyId,
            }))),
            ...favorites.items.map((favorite) => ({
                targetType: favorite.targetType,
                targetId: favorite.targetId,
            })),
            ...annotations.map((annotation) => ({
                targetType: annotation.targetType,
                targetId: annotation.targetId,
            })),
            ...spotlight.items.map((placement) => ({
                targetType: placement.targetType,
                targetId: placement.targetId,
            })),
            ...savedViews.items.flatMap((view) => view.topicIds.map((topicId) => ({
                targetType: "topic",
                targetId: topicId,
            }))),
            ...readStates.map((readState) => ({
                targetType: "story" as const,
                targetId: readState.storyId,
            })),
        ]);

        const data = {
            labels: [...labelDetails].sort(byId),
            collections: [...collectionDetails].sort(byId),
            favorites: [...favorites.items].sort((left, right) =>
                `${left.targetType}:${left.targetId}`.localeCompare(`${right.targetType}:${right.targetId}`)),
            annotations: [...annotations],
            savedViews: [...savedViews.items].sort(byId),
            boards: [...boardDetails].sort(byId),
            spotlightPlacements: [...spotlight.items].sort(byId),
            readStates: [...readStates],
            targets,
        };

        return {
            schemaVersion: 1,
            exportedAt: new Date().toISOString(),
            counts: {
                labels: data.labels.length,
                collections: data.collections.length,
                favorites: data.favorites.length,
                annotations: data.annotations.length,
                savedViews: data.savedViews.length,
                boards: data.boards.length,
                spotlightPlacements: data.spotlightPlacements.length,
                readStates: readStates.length,
                targets: data.targets.length,
            },
            data,
        };
    }
}
