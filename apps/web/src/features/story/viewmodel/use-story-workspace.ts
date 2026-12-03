import {
    useCallback,
    useRef,
    useState,
} from "react";
import { useGuardedList } from "@/shared/utils/list-write-guard";
import {
    type Annotation,
    type CollectionList,
    type EntryListItem,
    type EntryRelationType,
    type EntryStoryRelationType,
    type LabelList,
    type MigrateStoryUserStateCommand,
    type SplitStoryCommand,
    type StoryDetail,
    type StoryReadStateSnapshot,
    type StorySubtype,
    type UpdateStoryRevisionCommand,
} from "@cosmos/api-views";
import {
    loadRelatedStories,
    type RelatedStory,
} from "@/features/story/model/related-stories";
import type { StoryUserStateSnapshot } from "@/features/story/model/story-user-state";
import type { StoryEntryOption } from "@/features/story/model/entry-option";
import { client, readError } from "@/shared/model/client";
import { RELATED_STORY_PORTS } from "@/features/story/model/related-story-ports";
import { messages } from "@/shared/copy/messages";
import type { WorkspaceContext } from "@/shared/model/page-bridge";

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useStoryWorkspace(ctx: WorkspaceContext) {
    const [story, setStory] = useState<StoryDetail | null>(null);
    const [storySubtypes, setStorySubtypes] = useState<readonly StorySubtype[]>([]);
    const [relatedStories, setRelatedStories] = useState<readonly RelatedStory[]>([]);
    const [entryOptions, setEntryOptions] = useState<
        readonly Pick<EntryListItem, "id" | "title" | "sourceName">[]
    >([]);
    const [keyFactEntryOptions, setKeyFactEntryOptions] = useState<readonly StoryEntryOption[]>([]);
    const [labels, setLabels] = useState<LabelList>({ items: [] });
    const [collections, setCollections] = useState<CollectionList>({ items: [] });
    /** 分类与收藏夹都是"用户动作会写、周期刷新也会写"的列表，两条路径都要过守卫。 */
    const labelList = useGuardedList(setLabels);
    const collectionList = useGuardedList(setCollections);
    const [storyAnnotations, setStoryAnnotations] = useState<readonly Annotation[]>([]);
    const [openingStoryId, setOpeningStoryId] = useState<string | null>(null);
    const openStoryIdRef = useRef<string | null>(null);
    const refreshRelatedStories = useCallback(async (detail: StoryDetail): Promise<void> => {
        try {
            const next = await loadRelatedStories(detail, RELATED_STORY_PORTS);
            if (openStoryIdRef.current === detail.story.id) {
                setRelatedStories(next);
            }
        } catch {
            if (openStoryIdRef.current === detail.story.id) {
                setRelatedStories([]);
            }
        }
    }, []);

    /**
     * 打开一条 Story 并把它相关的读模型一起取回。
     *
     * **必须身份稳定**：阅读页把它放进挂载 effect 的依赖里。写成普通 async 函数时每次渲染
     * 都是新身份，effect 每渲染重跑一次 → `setStory` → 再渲染，形成自激取数循环
     * （实测 3 秒内对同一条 Story 发了 349 次请求，页内跳转与提交后的重读都被拖住）。
     */
    const openStory = useCallback(async (storyId: string): Promise<void> => {
        setOpeningStoryId(storyId);
        ctx.setError(null);
        try {
        const [storyDetail, storyCollections, entryPage] = await Promise.all([
            client.story(storyId),
            client.listCollections({ storyId }),
            // 证据关系候选：最近条目里排除本 Story 自己的成员。
            client.entries({ limit: 50 }),
        ]);
        // 批注按 canonical Story id 归属：Feed 传入的 id 可能指向已归并的旧 Story。
        const annotationList = await client.listAnnotations({
            targetType: "story",
            targetId: storyDetail.story.id,
        });
        setStory(storyDetail);
        collectionList.writeLocal(storyCollections);
        setStoryAnnotations(annotationList.items);
        setEntryOptions(entryPage.items
            .filter((item) => item.storyId !== storyDetail.story.id)
            .map((item) => ({
                id: item.id,
                title: item.title,
                sourceName: item.sourceName,
            })));
        // 关键事实的出处可以是任何条目、不要求属于本 Story（ADR-0021 决定 3），
        // 所以这里保留全量已加载条目，只标记成员身份供界面分组排序。
        setKeyFactEntryOptions(entryPage.items.map((item) => ({
            id: item.id,
            title: item.title,
            sourceName: item.sourceName,
            isMember: item.storyId === storyDetail.story.id,
        })));
            // 相关内容是附加区块：先渲染 Story，再后台补齐，读取失败不阻塞阅读。
            openStoryIdRef.current = storyDetail.story.id;
            setRelatedStories([]);
            void refreshRelatedStories(storyDetail);
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            setOpeningStoryId(null);
        }
    }, [collectionList, ctx, refreshRelatedStories]);

    const closeStory = useCallback((): void => {
        openStoryIdRef.current = null;
        setStory(null);
        setRelatedStories([]);
        setEntryOptions([]);
        setKeyFactEntryOptions([]);
    }, []);

    /** 证据关系写命令返回 canonical StoryDetail，直接刷新面板即可。 */
    const linkEntryStory = async (input: {
        entryId: string;
        relationType: EntryStoryRelationType;
    }): Promise<void> => {
        if (!story) {
            return;
        }
        const updated = await client.linkEntryStory({
            entryId: input.entryId,
            storyId: story.story.id,
            relationType: input.relationType,
        });
        setStory(updated);
    };

    const unlinkEntryStory = async (entryId: string): Promise<void> => {
        if (!story) {
            return;
        }
        const updated = await client.unlinkEntryStory({
            entryId,
            storyId: story.story.id,
        });
        setStory(updated);
    };

    /**
     * 条目↔条目关系挂在条目内容身份上，不属于本 Story：写命令返回的是
     * fromEntryId 那一侧的 EntryDetail，所以要重读 Story 面板才能刷新成员行
     * （ADR-0022 决定 4）。
     */
    const linkEntryRelation = async (input: {
        fromEntryId: string;
        toEntryId: string;
        relationType: EntryRelationType;
    }): Promise<void> => {
        if (!story) {
            return;
        }
        await client.linkEntryRelation({ ...input, actor: "user" });
        setStory(await client.story(story.story.id));
    };

    const unlinkEntryRelation = async (input: {
        fromEntryId: string;
        toEntryId: string;
    }): Promise<void> => {
        if (!story) {
            return;
        }
        await client.unlinkEntryRelation({ ...input, actor: "user" });
        setStory(await client.story(story.story.id));
    };

    const updateStoryRevision = async (command: UpdateStoryRevisionCommand): Promise<void> => {
        if (!story) {
            return;
        }
        const updated = await client.updateStoryRevision(story.story.id, command);
        setStory(updated);
    };

    const mergeStory = async (obsoleteStoryId: string): Promise<void> => {
        if (!story) {
            return;
        }
        const updated = await client.mergeStories({
            canonicalStoryId: story.story.id,
            obsoleteStoryIds: [obsoleteStoryId],
        });
        setStory(updated);
    };

    const splitStory = async (command: SplitStoryCommand): Promise<void> => {
        if (!story) {
            return;
        }
        // 拆分命令返回历史壳，面板随即切换到壳视图（后继列表可继续打开）。
        const updated = await client.splitStory(story.story.id, command);
        setStory(updated);
        await refreshRelatedStories(updated);
    };

    /**
     * 读取拆分家族某个成员上的 Story 级用户状态，供迁移表单的来源侧使用。
     * 批注/收藏夹/看板固定各自有独立读端点，这里按同一个 Story 目标合并成一份清单。
     */
    const loadStoryUserState = useCallback(async (storyId: string): Promise<StoryUserStateSnapshot> => {
        const [detail, storyCollections, annotationList, placements] = await Promise.all([
            client.story(storyId),
            client.listCollections({ storyId }),
            client.listAnnotations({ targetType: "story", targetId: storyId }),
            client.listSpotlightPlacements(),
        ]);
        return {
            favorite: detail.favorited,
            readState: detail.readState?.lastSeenRevisionId != null,
            labels: detail.labels.map((label) => ({ id: label.id, name: label.name })),
            collections: storyCollections.items
                .filter((collection) => collection.containsStory === true)
                .map((collection) => ({ id: collection.id, name: collection.name })),
            annotations: annotationList.items.map((annotation) => ({
                id: annotation.id,
                name: annotation.body,
            })),
            placements: placements.items
                .filter((placement) => placement.targetType === "story"
                    && placement.targetId === storyId)
                .map((placement) => ({ id: placement.id, name: placement.boardId })),
        };
    }, []);

    /**
     * 在同一个拆分家族内迁移 Story 级用户状态（ADR-0020）；反向调用即撤销。
     * 迁完后重读当前面板：历史壳上的标记清单可能刚刚变少。
     */
    const migrateStoryUserState = async (input: {
        sourceStoryId: string;
        command: MigrateStoryUserStateCommand;
    }): Promise<void> => {
        const result = await client.migrateStoryUserState(input.sourceStoryId, {
            ...input.command,
            actor: "user",
        });
        const counts = [
            result.favorite,
            result.labelAssignments,
            result.collectionItems,
            result.annotations,
            result.spotlightPlacements,
            ...(result.readState ? [result.readState] : []),
        ];
        const moved = counts.reduce((sum, count) => sum + count.moved, 0);
        const deduped = counts.reduce((sum, count) => sum + count.deduped, 0);
        ctx.setNotice(deduped > 0
            ? messages.notices.story.userStateMigratedWithSkipped(moved, deduped)
            : messages.notices.story.userStateMigrated(moved));
        if (story) {
            setStory(await client.story(story.story.id));
            await refreshStoryCollections();
            await refreshStoryAnnotations();
        }
    };

    /**
     * 读标签目录。阅读页与信息库都挂载这个 hook，但都不走首页那条「feed 顺带读标签」的路径，
     * 所以必须各自显式加载：不加载时 `labels.items` 恒为空，打标签的下拉与按标签筛选的 chip
     * 都**不会渲染**（实测：Story 页无法打标签、信息库没有标签筛选）。
     */
    const loadLabels = useCallback(async (): Promise<void> => {
        const read = labelList.beginRead();
        try {
            labelList.writeFromRead(await client.listLabels(), read);
        } catch {
            // 标签目录读取失败不阻断页面；打标签下拉退化为空。
        }
    }, [labelList]);

    /** 标签/收藏变更后重读打开的 Story，并把标签列表刷到最新指派计数。 */
    const refreshStoryWithLabels = async (): Promise<void> => {
        if (!story) {
            return;
        }
        const [nextStory, nextLabels] = await Promise.all([
            client.story(story.story.id),
            client.listLabels(),
        ]);
        setStory(nextStory);
        labelList.writeLocal(nextLabels);
        await refreshRelatedStories(nextStory);
    };

    /** 刷新当前 Story 的收藏夹成员视图（携带 containsStory 与 itemCount）。 */
    const refreshStoryCollections = async (): Promise<void> => {
        if (!story) {
            return;
        }
        collectionList.writeLocal(await client.listCollections({ storyId: story.story.id }));
    };

    const toggleStoryFavorite = async (favorited: boolean): Promise<void> => {
        if (!story) {
            return;
        }
        if (favorited) {
            await client.setFavorite({ targetType: "story", targetId: story.story.id });
                ctx.setNotice(messages.notices.story.favorited);
        } else {
            await client.unsetFavorite({ targetType: "story", targetId: story.story.id });
                ctx.setNotice(messages.notices.story.unfavorited);
        }
        setStory(await client.story(story.story.id));
    };

    const markStoryRead = useCallback(async (
        options?: { storyId?: string; silent?: boolean },
    ): Promise<StoryReadStateSnapshot | null> => {
        const targetId = options?.storyId ?? openStoryIdRef.current ?? story?.story.id;
        if (!targetId) {
            return null;
        }
        const snapshot = await client.markStoryRead({ storyId: targetId });
        setStory((prev) => (
            prev && prev.story.id === snapshot.storyId
                ? { ...prev, readState: snapshot }
                : prev
        ));
        if (!options?.silent) {
            ctx.setNotice(messages.notices.story.markedRead);
        }
        return snapshot;
    }, [ctx, story?.story.id]);

    const markStoryUnread = useCallback(async (storyId?: string): Promise<StoryReadStateSnapshot | null> => {
        const targetId = storyId ?? openStoryIdRef.current ?? story?.story.id;
        if (!targetId) {
            return null;
        }
        const snapshot = await client.markStoryUnread({ storyId: targetId });
        setStory((prev) => (
            prev && prev.story.id === snapshot.storyId
                ? { ...prev, readState: snapshot }
                : prev
        ));
        ctx.setNotice(messages.notices.story.markedUnread);
        return snapshot;
    }, [ctx, story?.story.id]);

    const attachLabelToStory = async (labelId: string): Promise<void> => {
        if (!story) {
            return;
        }
        await client.attachLabel({
            labelId,
            targetType: "story",
            targetId: story.story.id,
        });
        await refreshStoryWithLabels();
    };

    const detachLabelFromStory = async (labelId: string): Promise<void> => {
        if (!story) {
            return;
        }
        await client.detachLabel({
            labelId,
            targetType: "story",
            targetId: story.story.id,
        });
        await refreshStoryWithLabels();
    };

    const toggleStoryCollection = async (
        collectionId: string,
        member: boolean,
    ): Promise<void> => {
        if (!story) {
            return;
        }
        if (member) {
            await client.removeCollectionItem(collectionId, { storyId: story.story.id });
                ctx.setNotice(messages.notices.story.collectionRemoved);
        } else {
            await client.addCollectionItem(collectionId, { storyId: story.story.id });
                ctx.setNotice(messages.notices.story.collectionAdded);
        }
        await refreshStoryCollections();
    };

    const refreshStoryAnnotations = async (): Promise<void> => {
        if (!story) {
            return;
        }
        const list = await client.listAnnotations({
            targetType: "story",
            targetId: story.story.id,
        });
        setStoryAnnotations(list.items);
    };

    const createStoryAnnotation = async (input: {
        body: string;
        quote?: string | null;
    }): Promise<void> => {
        if (!story) {
            return;
        }
        await client.createAnnotation({
            targetType: "story",
            targetId: story.story.id,
            body: input.body,
            quote: input.quote ?? null,
        });
        ctx.setNotice(messages.notices.story.annotationCreated);
        await refreshStoryAnnotations();
    };

    const updateStoryAnnotation = async (
        annotationId: string,
        input: { body: string; quote?: string | null },
    ): Promise<void> => {
        if (!story) {
            return;
        }
        await client.updateAnnotation(annotationId, {
            body: input.body,
            quote: input.quote ?? null,
        });
        ctx.setNotice(messages.notices.story.annotationUpdated);
        await refreshStoryAnnotations();
    };

    const deleteStoryAnnotation = async (annotationId: string): Promise<void> => {
        if (!story) {
            return;
        }
        await client.deleteAnnotation(annotationId);
        ctx.setNotice(messages.notices.story.annotationDeleted);
        await refreshStoryAnnotations();
    };


    return {
        attachLabelToStory,
        closeStory,
        collections,
        collectionList,
        createStoryAnnotation,
        deleteStoryAnnotation,
        detachLabelFromStory,
        entryOptions,
        keyFactEntryOptions,
        labels,
        labelList,
        linkEntryRelation,
        linkEntryStory,
        loadLabels,
        loadStoryUserState,
        markStoryRead,
        markStoryUnread,
        mergeStory,
        migrateStoryUserState,
        openStory,
        openingStoryId,
        refreshRelatedStories,
        relatedStories,
        setStory,
        setStorySubtypes,
        splitStory,
        story,
        storyAnnotations,
        storySubtypes,
        toggleStoryCollection,
        toggleStoryFavorite,
        unlinkEntryRelation,
        unlinkEntryStory,
        updateStoryAnnotation,
        updateStoryRevision,
    };
}
