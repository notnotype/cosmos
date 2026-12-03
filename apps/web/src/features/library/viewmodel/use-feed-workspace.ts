import {
    useCallback,
    useEffect,
    useRef,
    useState,
} from "react";
import {
    type FeedItem,
    type SavedView,
    type SearchQuery,
    type SourceSnapshot,
    type StoryReadStateSnapshot,
} from "@cosmos/api-views";
import {
    client,
    readError,
    toBoundaryIso,
    toDateInputValue,
} from "@/shared/model/client";
import { messages } from "@/shared/copy/messages";
import { useGuardedList } from "@/shared/utils/list-write-guard";
import type { UseFormReturn } from "react-hook-form";

import type { SearchFormValues } from "@/features/library/model/search-form";
import type { WorkspaceContext } from "@/shared/model/page-bridge";
import type { useStoryWorkspace } from "@/features/story";

type StoryApi = ReturnType<typeof useStoryWorkspace>;

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useFeedWorkspace(
    ctx: WorkspaceContext,
    storyApi: StoryApi,
    searchForm: UseFormReturn<SearchFormValues>,
    setSources: (next: readonly SourceSnapshot[]) => void,
) {
    const [feed, setFeed] = useState<readonly FeedItem[]>([]);
    const [nextCursor, setNextCursor] = useState<string | null>(null);
    const [activeSearch, setActiveSearch] = useState<SearchQuery | null>(null);
    /**
     * 当前生效的搜索条件与它的版本号。Feed 状态有多个异步写入者（首次加载、SSE 触发的
     * refresh、搜索、套用视图、分页），判定"这次响应还算不算数"不能只看谁最后发起：
     * SSE 触发的 refresh 可能在搜索提交之后才发起，却因为读的是旧闭包而带着旧条件。
     * 所以把当前查询与版本号放进 ref——提交新条件时同步自增，响应返回时比对版本，
     * 条件已变就丢弃结果。这样"提示语说 0 条、列表却残留旧内容"不再可能出现。
     */
    const activeSearchRef = useRef<SearchQuery | null>(null);
    const searchGeneration = useRef(0);
    /** 提交新的搜索条件：同步更新 ref 与版本号，并返回本次写入应比对的版本。 */
    const beginSearch = useCallback((query: SearchQuery | null): number => {
        activeSearchRef.current = query;
        searchGeneration.current += 1;
        return searchGeneration.current;
    }, []);
    const isSearchWriteCurrent = useCallback(
        (generation: number): boolean => generation === searchGeneration.current,
        [],
    );
    const [savedViews, setSavedViews] = useState<readonly SavedView[]>([]);
    const savedViewList = useGuardedList(setSavedViews);
    /**
     * 来源列表只有读取这一个写入者，所以不需要本地写入守卫；但读取之间仍要排序——
     * 先发起的那次读取晚落地时，同样会把刚建出来的来源抹掉。
     */
    const sourceList = useGuardedList(setSources);
    const [savedViewName, setSavedViewName] = useState("");
    const [loadingMore, setLoadingMore] = useState(false);
    const feedRef = useRef<readonly FeedItem[]>([]);
    useEffect(() => {
        feedRef.current = feed;
    }, [feed]);
    const [togglingStoryIds, setTogglingStoryIds] = useState<ReadonlySet<string>>(() => new Set());
    const togglingStoryIdsRef = useRef<Set<string>>(new Set());
    const [markingPageRead, setMarkingPageRead] = useState(false);
    const markingPageReadRef = useRef(false);
    const refresh = useCallback(async (): Promise<void> => {
        const generation = searchGeneration.current;
        // 用户可变列表的版本必须在**发起抓取之前**取：落地时若用户已经改过，这批快照就是旧的。
        const labelRead = storyApi.labelList.beginRead();
        const collectionRead = storyApi.collectionList.beginRead();
        const savedViewRead = savedViewList.beginRead();
        const sourceRead = sourceList.beginRead();
        ctx.setError(null);
        ctx.setLoading(true);
        try {
            const [nextFeed, nextSources, nextLabels, nextCollections, nextSavedViews] = await Promise.all([
                activeSearchRef.current
                    ? client.search(activeSearchRef.current)
                    : client.feed(),
                client.listSources(),
                client.listLabels(),
                // 打开 Story 时集合列表要带 containsStory 成员信息；关闭时只刷平铺列表。
                client.listCollections(storyApi.story ? { storyId: storyApi.story.story.id } : {}),
                client.listSavedViews(),
            ]);
            // 陈旧响应有两条判定轴，别混：
            // - Feed 与游标属于"当前搜索条件"，怕的是条件已变 → 比 searchGeneration；
            // - 分类/收藏夹/已保存视图/来源是列表状态，怕的是这份快照本身已经旧了 →
            //   比各自的读取票据（是不是最新一次读取、期间用户有没有改过）。
            //   一次刷新可能在用户创建标签之前抓到空列表、却在创建之后落地，把新值覆盖回旧值。
            // 来源列表没有本地写入者，票据里的版本恒定，只有"是不是最新读取"这一条在起作用。
            sourceList.writeFromRead(nextSources, sourceRead);
            storyApi.labelList.writeFromRead(nextLabels, labelRead);
            storyApi.collectionList.writeFromRead(nextCollections, collectionRead);
            savedViewList.writeFromRead(nextSavedViews.items, savedViewRead);
            if (!isSearchWriteCurrent(generation)) {
                return;
            }
            setFeed(nextFeed.items);
            setNextCursor(nextFeed.nextCursor);
        } catch (caught) {
            if (isSearchWriteCurrent(generation)) {
                ctx.setError(readError(caught));
            }
        } finally {
            ctx.setLoading(false);
        }
    }, [storyApi.story, isSearchWriteCurrent, savedViewList, sourceList]);

    /**
     * SSE 与首次加载只跑一次：refresh 经 latest-ref 读取，
     * 搜索条件变化不再拆掉重连事件流（重连会让浏览器记录请求失败）。
     */
    const clearSearch = useCallback(async (): Promise<void> => {
        searchForm.reset();
        const generation = beginSearch(null);
        setActiveSearch(null);
        ctx.setError(null);
        try {
            const result = await client.feed();
            if (!isSearchWriteCurrent(generation)) {
                return;
            }
            setFeed(result.items);
            setNextCursor(result.nextCursor);
            ctx.setNotice(messages.notices.feed.restored);
        } catch (caught) {
            if (isSearchWriteCurrent(generation)) {
                ctx.setError(readError(caught));
            }
        }
    }, [searchForm, beginSearch, isSearchWriteCurrent]);

    /** 保存视图记录当前搜索表单的全部条件，包括分类（Label）与 Topic 多选。 */
    const saveCurrentSearchAsView = async (name: string): Promise<void> => {
        const trimmedName = name.trim();
        if (trimmedName === "") {
            return;
        }
        const values = searchForm.getValues();
        ctx.setError(null);
        // SavedView 合同支持关键词/来源/时间/分类/Topic/阅读状态；
        // 带了作者/媒体类型/录入状态等存不下的条件就拒绝保存，而不是让条件被静默丢掉。
        const unsupported: (string | null)[] = [
            values.author?.trim() ? messages.notices.feed.fieldLabels.author : null,
            values.contentKind ? messages.notices.feed.fieldLabels.contentKind : null,
            values.assetStatus ? messages.notices.feed.fieldLabels.assetStatus : null,
        ];
        const unsupportedLabels = unsupported.filter((label): label is string => label !== null);
        if (unsupportedLabels.length > 0) {
            ctx.setError(messages.notices.feed.viewUnsupported(unsupportedLabels.join("、")));
            return;
        }
        try {
            await client.createSavedView({
                name: trimmedName,
                conditions: {
                    text: values.text?.trim() || null,
                    sourceId: values.sourceId?.trim() || null,
                    publishedAfter: toBoundaryIso(values.publishedAfter, false) ?? null,
                    publishedBefore: toBoundaryIso(values.publishedBefore, true) ?? null,
                    labelIds: values.labelIds,
                    topicIds: values.topicIds,
                    readStatus: values.readStatus || null,
                },
            });
            setSavedViewName("");
            savedViewList.writeLocal((await client.listSavedViews()).items);
            ctx.setNotice(messages.notices.feed.viewSaved(trimmedName));
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    /** 套用视图 = 用视图条件重跑 search，并写回 activeSearch 让分页/刷新沿用同一筛选。 */
    const applySavedView = async (view: SavedView): Promise<void> => {
        searchForm.reset({
            text: view.text ?? "",
            sourceId: view.sourceId ?? "",
            publishedAfter: toDateInputValue(view.publishedAfter),
            publishedBefore: toDateInputValue(view.publishedBefore),
            labelIds: view.labelIds,
            topicIds: view.topicIds,
            readStatus: view.readStatus ?? "",
            // 视图存不下这三个条件（LIB-005，Phase 4），套用时显式清空，
            // 否则表单会残留上一次搜索的作者/媒体筛选。
            author: "",
            contentKind: "",
            assetStatus: "",
        });
        ctx.setError(null);
        try {
            const query: SearchQuery = {
                text: view.text ?? undefined,
                sourceId: view.sourceId ?? undefined,
                publishedAfter: view.publishedAfter ?? undefined,
                publishedBefore: view.publishedBefore ?? undefined,
                labelIds: view.labelIds.join(",") || undefined,
                topicIds: view.topicIds.join(",") || undefined,
                readStatus: view.readStatus ?? undefined,
                limit: 20,
            };
            const generation = beginSearch(query);
            const result = await client.search(query);
            if (!isSearchWriteCurrent(generation)) {
                return;
            }
            setActiveSearch(query);
            setFeed(result.items);
            setNextCursor(result.nextCursor);
            // 报告套用结果（条数），不是写入回执：走 info。
            ctx.setNotice(messages.notices.feed.viewApplied(view.name, result.items.length), "info");
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    const deleteSavedView = async (viewId: string): Promise<void> => {
        ctx.setError(null);
        try {
            await client.deleteSavedView(viewId);
            savedViewList.writeLocal((await client.listSavedViews()).items);
            ctx.setNotice(messages.notices.feed.viewDeleted);
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    /**
     * 相关内容是当前 Story 的派生视图：打开、改标签、改实体后都要重算，
     * 且切换 Story 后旧请求的结果必须丢弃。
     */
    const loadMore = async (): Promise<void> => {
        if (!nextCursor || loadingMore) {
            return;
        }
        setLoadingMore(true);
        ctx.setError(null);
        const generation = searchGeneration.current;
        try {
            const page = activeSearchRef.current
                ? await client.search({
                    ...activeSearchRef.current,
                    cursor: nextCursor,
                })
                : await client.feed({ cursor: nextCursor });
            if (!isSearchWriteCurrent(generation)) {
                return;
            }
            setFeed((current) => [...current, ...page.items]);
            setNextCursor(page.nextCursor);
        } catch (caught) {
            if (isSearchWriteCurrent(generation)) {
                ctx.setError(readError(caught));
            }
        } finally {
            setLoadingMore(false);
        }
    };

    const toggleItemReadState = useCallback(async (storyId: string, nextRead: boolean): Promise<void> => {
        if (togglingStoryIdsRef.current.has(storyId)) {
            return;
        }
        togglingStoryIdsRef.current.add(storyId);
        setTogglingStoryIds(new Set(togglingStoryIdsRef.current));
        ctx.setError(null);
        try {
            const snapshot = nextRead
                ? await client.markStoryRead({ storyId })
                : await client.markStoryUnread({ storyId });
            setFeed((current) =>
                current.map((item) => (item.storyId === storyId ? { ...item, readState: snapshot } : item)),
            );
            const currentSearch = activeSearchRef.current;
            if (currentSearch?.readStatus) {
                const generation = searchGeneration.current;
                const result = await client.search(currentSearch);
                if (isSearchWriteCurrent(generation)) {
                    setFeed(result.items);
                    setNextCursor(result.nextCursor);
                }
            }
            ctx.setNotice(nextRead ? messages.notices.story.markedRead : messages.notices.story.markedUnread);
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            togglingStoryIdsRef.current.delete(storyId);
            setTogglingStoryIds(new Set(togglingStoryIdsRef.current));
        }
    }, [isSearchWriteCurrent]);

    const markCurrentPageRead = useCallback(async (): Promise<void> => {
        const storyIds = [
            ...new Set(
                feedRef.current
                    .filter((item) => item.readState?.status !== "read")
                    .map((item) => item.storyId),
            ),
        ];
        if (storyIds.length === 0 || markingPageReadRef.current) {
            return;
        }
        markingPageReadRef.current = true;
        setMarkingPageRead(true);
        ctx.setError(null);
        try {
            const result = await client.batchMarkStoriesRead({ storyIds });
            const byStoryId = new Map<string, StoryReadStateSnapshot>(
                result.items.map((item) => [item.storyId, item]),
            );
            setFeed((current) =>
                current.map((item) => {
                    const next = byStoryId.get(item.storyId);
                    return next ? { ...item, readState: next } : item;
                }),
            );
            const currentSearch = activeSearchRef.current;
            if (currentSearch?.readStatus) {
                const generation = searchGeneration.current;
                const refreshed = await client.search(currentSearch);
                if (isSearchWriteCurrent(generation)) {
                    setFeed(refreshed.items);
                    setNextCursor(refreshed.nextCursor);
                }
            }
            ctx.setNotice(messages.notices.feed.batchMarkedRead(result.updatedCount));
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            markingPageReadRef.current = false;
            setMarkingPageRead(false);
        }
    }, [isSearchWriteCurrent]);


    return {
        activeSearch,
        applySavedView,
        beginSearch,
        clearSearch,
        deleteSavedView,
        feed,
        isSearchWriteCurrent,
        loadMore,
        markCurrentPageRead,
        markingPageRead,
        loadingMore,
        nextCursor,
        refresh,
        saveCurrentSearchAsView,
        savedViewName,
        savedViews,
        setActiveSearch,
        setFeed,
        setNextCursor,
        setSavedViewName,
        toggleItemReadState,
        togglingStoryIds,
    };
}
