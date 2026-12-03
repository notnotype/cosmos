import { useEffect, useState, type ReactNode } from "react";

import { readStatusFilterSchema } from "@cosmos/api-views";
import type {
    BoardBlock,
    CollectionDetail,
    DeepReadArtifactListItem,
    FeedItem,
    HttpCosmosClient,
    ReadStatusFilter,
    SavedView,
    SpotlightPlacement,
    TopicSummary,
} from "@cosmos/api-views";

import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";

import { ReadStateBadge } from "@/shared/shell/read-state-badge";
import { messages } from "@/shared/copy/messages";
import { BlockPlaceholder, blockLimit, configString } from "./shared";
import { BoardWorkspaceListBlock } from "./workspace-list-block";


type BoardBlockContentProps = {
    block: BoardBlock;
    client: HttpCosmosClient;
    boardId: string;
    planListSlot: ReactNode;
    savedViews: readonly SavedView[];
    topics: readonly TopicSummary[];
    openingTopicId: string | null;
    onOpenTopic: (topicId: string) => void;
    onOpenStory: (storyId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
    onOpenWorkspace?: (workspaceId: string) => void;
    refreshToken: number;
};

export function BoardBlockContent({
    block,
    client,
    boardId,
    planListSlot,
    savedViews,
    topics,
    openingTopicId,
    onOpenTopic,
    onOpenStory,
    onOpenArtifact,
    onOpenWorkspace,
    refreshToken,
}: BoardBlockContentProps) {
    switch (block.type) {
        case "feed": {
            const savedViewId = configString(block, "savedViewId");
            // 悬空引用（视图被删）降级占位；未绑定不是错误，按最新内容流渲染
            // （ADR-0010 决定 5，按维护者 2026-09-15 裁定收窄为「悬空才占位」）。
            if (savedViewId && !savedViews.some((view) => view.id === savedViewId)) {
                return <BlockPlaceholder text="绑定的已保存视图不存在或已被删除。" />;
            }
            const savedView = savedViews.find((view) => view.id === savedViewId) ?? null;
            const readStatusRaw = configString(block, "readStatus");
            const parsedReadStatus = readStatusRaw ? readStatusFilterSchema.safeParse(readStatusRaw) : null;
            const readStatus = parsedReadStatus?.success ? parsedReadStatus.data : undefined;
            return (
                <BoardFeedBlock
                    key={`${savedView?.id ?? "latest"}:${readStatus ?? "default"}`}
                    client={client}
                    savedView={savedView}
                    readStatus={readStatus}
                    limit={blockLimit(block, 5)}
                    refreshToken={refreshToken}
                    onOpenStory={onOpenStory}
                />
            );
        }
        case "spotlight":
            return (
                <BoardSpotlightBlock
                    client={client}
                    boardId={boardId}
                    onOpenStory={onOpenStory}
                    onOpenArtifact={onOpenArtifact}
                    onOpenWorkspace={onOpenWorkspace}
                    onOpenTopic={onOpenTopic}
                    refreshToken={refreshToken}
                />
            );
        case "source-health":
            return <>{planListSlot}</>;
        case "topic-list":
            return (
                <BoardTopicListBlock
                    topics={topics.slice(0, blockLimit(block, 20))}
                    openingTopicId={openingTopicId}
                    onOpenTopic={onOpenTopic}
                />
            );
        case "collection": {
            const collectionId = configString(block, "collectionId");
            if (!collectionId) {
                return <BlockPlaceholder text="此区块尚未绑定收藏夹；可在编辑模式中选择。" />;
            }
            return (
                <BoardCollectionBlock
                    key={collectionId}
                    client={client}
                    collectionId={collectionId}
                    limit={blockLimit(block, 20)}
                    refreshToken={refreshToken}
                    onOpenStory={onOpenStory}
                />
            );
        }
        case "artifact-list":
            return (
                <BoardArtifactListBlock
                    client={client}
                    limit={blockLimit(block, 10)}
                    refreshToken={refreshToken}
                    onOpenStory={onOpenStory}
                    onOpenArtifact={onOpenArtifact}
                />
            );
        case "workspace-list":
            return (
                <BoardWorkspaceListBlock
                    client={client}
                    limit={blockLimit(block, 6)}
                    refreshToken={refreshToken}
                    onOpenWorkspace={onOpenWorkspace}
                />
            );
        default:
            return <BlockPlaceholder text={`未知区块类型：${block.type}，可在编辑模式中移除。`} />;
    }
}

type BoardTopicListBlockProps = {
    topics: readonly TopicSummary[];
    openingTopicId: string | null;
    onOpenTopic: (topicId: string) => void;
};

function BoardTopicListBlock({ topics, openingTopicId, onOpenTopic }: BoardTopicListBlockProps) {
    if (topics.length === 0) {
        return <BlockPlaceholder text="尚未创建 Topic；在 Story 详情里可创建并加入。" />;
    }
    return (
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {topics.map((item) => (
                <li key={item.id}>
                    <button
                        type="button"
                        data-topic-id={item.id}
                        disabled={openingTopicId === item.id}
                        onClick={() => onOpenTopic(item.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 py-2 text-left text-sm hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-60"
                    >
                        <span className="truncate">{item.title}</span>
                        <Badge variant="secondary">{item.memberCount}</Badge>
                    </button>
                </li>
            ))}
        </ul>
    );
}

export type BoardFeedBlockProps = {
    client: Pick<HttpCosmosClient, "feed" | "search">;
    /** 绑定的已保存视图；null 表示未绑定。 */
    savedView: SavedView | null;
    readStatus?: ReadStatusFilter;
    limit: number;
    refreshToken?: number;
    onOpenStory: (storyId: string) => void;
};

export type BoardFeedViewProps = {
    state: "loading" | "loaded" | "failed";
    items: readonly FeedItem[];
    savedView: SavedView | null;
    onOpenStory: (storyId: string) => void;
};

export function resolveFeedBlockReadStatus(
    readStatus: ReadStatusFilter | undefined,
    savedView: SavedView | null,
): ReadStatusFilter | undefined {
    return readStatus ?? savedView?.readStatus ?? undefined;
}

export async function fetchBoardFeedItems(
    client: Pick<HttpCosmosClient, "feed" | "search">,
    options: {
        savedView: SavedView | null;
        readStatus?: ReadStatusFilter;
        limit: number;
    },
): Promise<readonly FeedItem[]> {
    const effectiveReadStatus = resolveFeedBlockReadStatus(options.readStatus, options.savedView);
    const result = options.savedView
        ? await client.search({
            text: options.savedView.text ?? undefined,
            sourceId: options.savedView.sourceId ?? undefined,
            publishedAfter: options.savedView.publishedAfter ?? undefined,
            publishedBefore: options.savedView.publishedBefore ?? undefined,
            labelIds: options.savedView.labelIds.join(",") || undefined,
            topicIds: options.savedView.topicIds.join(",") || undefined,
            readStatus: effectiveReadStatus,
            limit: options.limit,
        })
        : await client.feed({
            limit: options.limit,
            readStatus: effectiveReadStatus,
        });
    return result.items;
}

export function BoardFeedView({ state, items, savedView, onOpenStory }: BoardFeedViewProps) {
    if (state === "loading") {
        return <BlockPlaceholder text="正在读取内容流…" />;
    }
    if (state === "failed") {
        return <BlockPlaceholder text="内容流读取失败；稍后可刷新重试。" />;
    }
    if (items.length === 0) {
        return (
            <BlockPlaceholder
                text={savedView
                    ? `视图「${savedView.name}」没有匹配的内容。`
                    : "还没有已录入的内容。"}
            />
        );
    }
    return (
        <div className="flex flex-col gap-2">
            {savedView && (
                <p className="text-xs text-muted-foreground">视图「{savedView.name}」</p>
            )}
            <ul className="grid gap-1">
                {items.map((item) => (
                    // 同一 Story 可以有多张成员卡片，key 用条目身份（同 FeedBrowser）。
                    <li key={item.entryId}>
                        <button
                            type="button"
                            onClick={() => onOpenStory(item.storyId)}
                            className="flex w-full flex-col gap-1 rounded-sm border bg-card px-3 py-2 text-left hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                        >
                            <div className="flex w-full items-center justify-between gap-2">
                                <span className="min-w-0 truncate text-sm">{item.title}</span>
                                <ReadStateBadge readState={item.readState} hideWhenRead />
                            </div>
                            <span className="text-xs text-muted-foreground">{item.sourceName}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/**
 * 阅读流区块：自取数据并渲染紧凑内容流。未绑定视图时取最新内容，绑定后按该视图
 * 的条件取数——每个区块各自取数，互不干扰。父组件按绑定传 key：绑定切换时整体
 * 重挂载，状态回到 loading，effect 内不做同步 setState（同收藏夹区块）。
 */
export function BoardFeedBlock({
    client,
    savedView,
    readStatus,
    limit,
    refreshToken = 0,
    onOpenStory,
}: BoardFeedBlockProps) {
    const [items, setItems] = useState<readonly FeedItem[]>([]);
    const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");

    useEffect(() => {
        let cancelled = false;
        fetchBoardFeedItems(client, { savedView, readStatus, limit })
            .then((nextItems) => {
                if (!cancelled) { setItems(nextItems); setState("loaded"); }
            })
            .catch(() => {
                if (!cancelled) { setState("failed"); }
            });
        return () => { cancelled = true; };
    }, [client, limit, readStatus, refreshToken, savedView]);

    return (
        <BoardFeedView
            state={state}
            items={items}
            savedView={savedView}
            onOpenStory={onOpenStory}
        />
    );
}

type BoardCollectionBlockProps = {
    client: HttpCosmosClient;
    collectionId: string;
    limit: number;
    refreshToken?: number;
    onOpenStory: (storyId: string) => void;
};

/**
 * 命名收藏夹区块：自取收藏夹详情并渲染成员 Story。收藏夹被删除时降级占位
 * （ADR-0010 决定 5），不硬报错。父组件按 collectionId 传入 key：绑定切换
 * 时整体重挂载，状态回到 loading，effect 内不做同步 setState。
 */
function BoardCollectionBlock({
    client,
    collectionId,
    limit,
    refreshToken = 0,
    onOpenStory,
}: BoardCollectionBlockProps) {
    const [detail, setDetail] = useState<CollectionDetail | null>(null);
    const [state, setState] = useState<"loading" | "loaded" | "missing">("loading");

    useEffect(() => {
        let cancelled = false;
        client.collection(collectionId)
            .then((result) => {
                if (!cancelled) {
                    setDetail(result);
                    setState("loaded");
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setState("missing");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [client, collectionId, refreshToken]);

    if (state === "loading") {
        return <BlockPlaceholder text="正在读取收藏夹…" />;
    }
    if (state === "missing" || !detail) {
        return <BlockPlaceholder text="绑定的收藏夹不存在或已被删除。" />;
    }
    if (detail.stories.length === 0) {
        return <BlockPlaceholder text={`收藏夹「${detail.name}」还没有成员 Story。`} />;
    }
    return (
        <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">收藏夹「{detail.name}」</p>
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
                {detail.stories.slice(0, limit).map((story) => (
                    <li key={story.storyId}>
                        <button
                            type="button"
                            onClick={() => onOpenStory(story.storyId)}
                            className="flex w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 py-2 text-left text-sm hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                        >
                            <span className="min-w-0 truncate">{story.title}</span>
                            <ReadStateBadge readState={story.readState} hideWhenRead />
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

type BoardArtifactListBlockProps = {
    client: Pick<HttpCosmosClient, "listDeepReadArtifacts">;
    limit: number;
    refreshToken: number;
    onOpenStory: (storyId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
};

export type BoardArtifactListViewProps = {
    state: "loading" | "loaded" | "error";
    items: readonly DeepReadArtifactListItem[];
    onOpenStory: (storyId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
};

export function BoardArtifactListView({ state, items, onOpenStory, onOpenArtifact }: BoardArtifactListViewProps) {
    if (state === "loading") {
        return <BlockPlaceholder text={messages.home.blocks.artifactListLoading} />;
    }
    if (state === "error") {
        return <BlockPlaceholder text={messages.home.blocks.artifactListError} />;
    }
    if (items.length === 0) {
        return <BlockPlaceholder text={messages.home.blocks.artifactListEmpty} />;
    }
    return (
        <ul className="grid gap-1">
            {items.map((item) => {
                const headline = item.latest?.headline ?? item.storyTitle ?? item.storyId;
                const storySubtitle = item.storyTitle && item.storyTitle !== headline
                    ? item.storyTitle
                    : null;
                return (
                    <li key={item.artifactId} data-artifact-id={item.artifactId}>
                        <button
                            type="button"
                            onClick={() => (onOpenArtifact ?? onOpenStory)(item.storyId)}
                            className="flex w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 py-2 text-left hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                        >
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm">{headline}</p>
                                {storySubtitle ? (
                                    <p className="truncate text-xs text-muted-foreground">{storySubtitle}</p>
                                ) : null}
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                                {item.latest ? (
                                    <Badge variant="secondary">
                                        {messages.home.blocks.artifactListVersion(item.latest.revision)}
                                    </Badge>
                                ) : null}
                                {item.activeStatus ? (
                                    <Badge variant="outline">
                                        {messages.home.blocks.artifactListGenerating}
                                    </Badge>
                                ) : null}
                            </div>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

export function BoardArtifactListBlock({
    client,
    limit,
    refreshToken,
    onOpenStory,
    onOpenArtifact,
}: BoardArtifactListBlockProps) {
    const [items, setItems] = useState<readonly DeepReadArtifactListItem[]>([]);
    const [state, setState] = useState<"loading" | "loaded" | "error">("loading");

    useEffect(() => {
        let cancelled = false;
        client.listDeepReadArtifacts({ limit })
            .then((result) => {
                if (!cancelled) {
                    setItems(result.items);
                    setState("loaded");
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setState("error");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [client, limit, refreshToken]);

    return (
        <BoardArtifactListView
            state={state}
            items={items}
            onOpenStory={onOpenStory}
            onOpenArtifact={onOpenArtifact}
        />
    );
}

type BoardSpotlightBlockProps = {
    client: Pick<HttpCosmosClient, "listSpotlightPlacements" | "unpinSpotlight">;
    boardId: string;
    onOpenStory: (storyId: string) => void;
    onOpenTopic: (topicId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
    onOpenWorkspace?: (workspaceId: string) => void;
    refreshToken: number;
};

export type BoardSpotlightViewProps = {
    state: "loading" | "loaded" | "error";
    placements: readonly SpotlightPlacement[] | null;
    onOpenStory: (storyId: string) => void;
    onOpenTopic: (topicId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
    onOpenWorkspace?: (workspaceId: string) => void;
    onUnpin: (placementId: string) => void;
};

function spotlightBadgeLabel(targetType: string): string {
    if (targetType === "story") {
        return "Story";
    }
    if (targetType === "artifact") {
        return messages.home.spotlight.artifactBadge;
    }
    if (targetType === "workspace") {
        return messages.home.spotlight.workspaceBadge;
    }
    return "Topic";
}

export function BoardSpotlightView({
    state,
    placements,
    onOpenStory,
    onOpenTopic,
    onOpenArtifact,
    onOpenWorkspace,
    onUnpin,
}: BoardSpotlightViewProps) {
    if (state === "loading") {
        return <BlockPlaceholder text="正在读取固定内容…" />;
    }
    if (state === "error") {
        return <BlockPlaceholder text="固定内容读取失败。" />;
    }
    if (!placements || placements.length === 0) {
        return <BlockPlaceholder text="暂无固定内容；在 Story/Topic 详情中固定后会在热点区展示。" />;
    }
    return (
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
            {placements.map((placement) => {
                const badgeLabel = spotlightBadgeLabel(placement.targetType);
                const targetStoryId = placement.targetType === "artifact"
                    ? placement.targetStoryId?.trim() || null
                    : null;
                const clickable = placement.targetType === "story"
                    || placement.targetType === "topic"
                    || (placement.targetType === "artifact" && targetStoryId !== null)
                    || placement.targetType === "workspace";
                const label = (
                    <>
                        <Badge variant="secondary" className="mr-2">
                            {badgeLabel}
                        </Badge>
                        {placement.targetTitle ?? "（目标已不可读）"}
                    </>
                );
                return (
                    <li
                        key={placement.id}
                        data-placement-id={placement.id}
                        className="flex items-center justify-between gap-2 rounded-sm border bg-card px-3 py-2 text-sm"
                    >
                        {clickable ? (
                            <button
                                type="button"
                                onClick={() => {
                                    if (placement.targetType === "story") {
                                        onOpenStory(placement.targetId);
                                    } else if (placement.targetType === "topic") {
                                        onOpenTopic(placement.targetId);
                                    } else if (placement.targetType === "artifact" && targetStoryId) {
                                        (onOpenArtifact ?? onOpenStory)(targetStoryId);
                                    } else if (placement.targetType === "workspace") {
                                        onOpenWorkspace?.(placement.targetId);
                                    }
                                }}
                                className="min-w-0 flex-1 truncate text-left hover:text-primary focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                            >
                                {label}
                            </button>
                        ) : (
                            <span className="min-w-0 flex-1 truncate text-left">
                                {label}
                            </span>
                        )}
                        <Button
                            size="xs"
                            variant="ghost"
                            aria-label={`解除固定 ${placement.targetTitle ?? "这条内容"}`}
                            onClick={() => onUnpin(placement.id)}
                        >
                            解除
                        </Button>
                    </li>
                );
            })}
        </ul>
    );
}

/**
 * 人工固定 Spotlight 区块：自取本 Board 的 active placements（附带目标标题），
 * 点击打开目标、可逐项解除。自动 policy 推荐后置 Phase 4（REC-014）。
 */
export function BoardSpotlightBlock({
    client,
    boardId,
    onOpenStory,
    onOpenTopic,
    onOpenArtifact,
    onOpenWorkspace,
    refreshToken,
}: BoardSpotlightBlockProps) {
    const [placements, setPlacements] = useState<readonly SpotlightPlacement[] | null>(null);
    const [state, setState] = useState<"loading" | "loaded" | "error">("loading");

    const load = (): void => {
        client.listSpotlightPlacements({ boardId })
            .then((list) => {
                setPlacements(list.items);
                setState("loaded");
            })
            .catch(() => {
                setState("error");
            });
    };

    useEffect(() => {
        let cancelled = false;
        client.listSpotlightPlacements({ boardId })
            .then((list) => {
                if (!cancelled) {
                    setPlacements(list.items);
                    setState("loaded");
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setState("error");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [client, boardId, refreshToken]);

    return (
        <BoardSpotlightView
            state={state}
            placements={placements}
            onOpenStory={onOpenStory}
            onOpenTopic={onOpenTopic}
            onOpenArtifact={onOpenArtifact}
            onOpenWorkspace={onOpenWorkspace}
            onUnpin={(placementId) => {
                void client.unpinSpotlight(placementId).then(() => {
                    load();
                });
            }}
        />
    );
}
