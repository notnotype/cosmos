import { ExternalLink, Search, X } from "lucide-react";
import type { FormEventHandler, ReactNode } from "react";
import type { UseFormReturn } from "react-hook-form";
import { z } from "zod";

import type { AssetStatus, ContentKind, FeedItem, LabelRef, SearchQuery, SourceSnapshot, TopicSummary } from "@cosmos/api-views";
import { assetStatusSchema, contentKindSchema } from "@cosmos/api-views";

import {
    EMPTY_SEARCH_VALUES,
    searchSchema,
    type SearchFormValues,
} from "@/features/library/model/search-form";
import { messages } from "@/shared/copy/messages";
import { ReadStateBadge } from "@/shared/shell/read-state-badge";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

/** 媒体类型用内容形态表达（ING-017 的 `ContentKind`）。 */
const CONTENT_KIND_LABELS: Record<ContentKind, string> = {
    post: "帖子",
    article: "文章",
    video: "视频",
    audio: "音频",
    image: "图片",
    comment: "评论",
    listing: "列表",
};

/** 录入状态 = 该条目当前 Revision 的本地媒体保存状态，与资产四态一致。 */
const ASSET_STATUS_LABELS: Record<AssetStatus, string> = {
    saved: "已保存",
    metadata_only: "仅元数据",
    skipped: "未保存",
    failed: "保存失败",
};



/** 摘要摘录的最大字符数；约等于三行中文阅读宽度，超出部分以省略号收尾。 */
const EXCERPT_MAX_LENGTH = 240;
const EXCERPT_EMPTY_FALLBACK = "暂无摘要";
const HTML_ENTITY_PATTERN = /&(?:amp|lt|gt|quot|apos|#([0-9]+)|#x([0-9a-fA-F]+));/g;

function decodeHtmlEntities(value: string): string {
    const fromCodePoint = (codePoint: number, fallback: string): string => {
        // 超出 Unicode 范围的数值会让 String.fromCodePoint 抛错，此时保留实体原文。
        return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : fallback;
    };
    return value.replace(HTML_ENTITY_PATTERN, (match, decimal?: string, hex?: string) => {
        if (decimal) {
            return fromCodePoint(Number.parseInt(decimal, 10), match);
        }
        if (hex) {
            return fromCodePoint(Number.parseInt(hex, 16), match);
        }
        switch (match) {
            case "&amp;": {
                return "&";
            }
            case "&lt;": {
                return "<";
            }
            case "&gt;": {
                return ">";
            }
            case "&quot;": {
                return "\"";
            }
            case "&apos;": {
                return "'";
            }
            default: {
                return match;
            }
        }
    });
}

/**
 * RSS 摘要是不可信外部文本：只输出纯文本摘录，绝不作为 HTML 渲染。
 * 标签剥离与实体解码必须保持确定性（SSR 与客户端结果一致），因此不使用 DOMParser。
 */
export function toReadableExcerpt(value: string | null | undefined): string {
    if (!value) {
        return EXCERPT_EMPTY_FALLBACK;
    }
    const plain = decodeHtmlEntities(value.replace(/<[^>]*>/g, " "))
        .replace(/\s+/g, " ")
        .trim();
    if (plain.length === 0) {
        return EXCERPT_EMPTY_FALLBACK;
    }
    if (plain.length > EXCERPT_MAX_LENGTH) {
        return `${plain.slice(0, EXCERPT_MAX_LENGTH)}…`;
    }
    return plain;
}

/** 稳定的中文短日期；解析失败或空值返回 null，由调用方决定是否隐藏。 */
function formatFeedDate(value: string | null | undefined): string | null {
    if (!value) {
        return null;
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return null;
    }
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

type FeedBrowserProps = {
    activeSearch?: SearchQuery | null;
    feed: readonly FeedItem[];
    /** 分类筛选入口：列出全部标签，点选即按分类浏览。 */
    labels?: readonly LabelRef[];
    loading: boolean;
    loadingMore?: boolean;
    nextCursor: string | null;
    onClearSearch?: () => void;
    onLoadMore: () => Promise<void>;
    onOpenStory: (storyId: string) => Promise<void>;
    onMarkPageRead?: () => Promise<void> | void;
    onToggleReadState?: (storyId: string, nextRead: boolean) => Promise<void> | void;
    markingPageRead?: boolean;
    togglingStoryIds?: ReadonlySet<string>;
    onSubmit: FormEventHandler<HTMLFormElement>;
    openingStoryId?: string | null;
    refreshing?: boolean;
    /** 页面私有的搜索扩展（如已保存视图）；组件不感知其内容。 */
    searchExtras?: ReactNode;
    searchForm: UseFormReturn<SearchFormValues>;
    sources: readonly SourceSnapshot[];
    topics?: readonly TopicSummary[];
};

function activeFilterLabels(
    activeSearch: SearchQuery | null,
    sources: readonly SourceSnapshot[],
    labels: readonly LabelRef[],
    topics: readonly TopicSummary[],
): string[] {
    if (!activeSearch) {
        return [];
    }
    const chips: string[] = [];
    if (activeSearch.text) {
        chips.push(`“${activeSearch.text}”`);
    }
    if (activeSearch.sourceId) {
        const source = sources.find((candidate) => candidate.id === activeSearch.sourceId);
        chips.push(source ? `来源：${source.name}` : `来源：${activeSearch.sourceId}`);
    }
    const afterLabel = formatFeedDate(activeSearch.publishedAfter);
    if (afterLabel) {
        chips.push(`自 ${afterLabel}`);
    }
    const beforeLabel = formatFeedDate(activeSearch.publishedBefore);
    if (beforeLabel) {
        chips.push(`至 ${beforeLabel}`);
    }
    for (const labelId of activeSearch.labelIds?.split(",").filter(Boolean) ?? []) {
        const label = labels.find((candidate) => candidate.id === labelId);
        chips.push(`标签：${label ? label.name : labelId}`);
    }
    for (const topicId of activeSearch.topicIds?.split(",").filter(Boolean) ?? []) {
        const topic = topics.find((candidate) => candidate.id === topicId);
        chips.push(`Topic：${topic ? topic.title : topicId}`);
    }
    if (activeSearch.author) {
        chips.push(`作者：${activeSearch.author}`);
    }
    if (activeSearch.contentKind) {
        chips.push(`媒体类型：${CONTENT_KIND_LABELS[activeSearch.contentKind]}`);
    }
    if (activeSearch.assetStatus) {
        chips.push(`录入状态：${ASSET_STATUS_LABELS[activeSearch.assetStatus]}`);
    }
    if (activeSearch.readStatus) {
        chips.push(messages.readState.filterChip(messages.readState.filters[activeSearch.readStatus]));
    }
    return chips;
}

export function FeedBrowser({
    activeSearch = null,
    feed,
    labels = [],
    loading,
    loadingMore = false,
    nextCursor,
    onClearSearch,
    onLoadMore,
    onOpenStory,
    onSubmit,
    onMarkPageRead,
    onToggleReadState,
    markingPageRead = false,
    togglingStoryIds,
    openingStoryId = null,
    refreshing = false,
    searchExtras,
    searchForm,
    sources,
    topics = [],
}: FeedBrowserProps) {
    const filterChips = activeFilterLabels(activeSearch, sources, labels, topics);
    const hasUnreadOrUpdated = feed.some((item) => item.readState?.status !== "read");
    const selectedLabelIds = searchForm.watch("labelIds") ?? [];
    const selectedTopicIds = searchForm.watch("topicIds") ?? [];
    const toggleSelection = (
        field: "labelIds" | "topicIds",
        selected: readonly string[],
        value: string,
    ): void => {
        const next = selected.includes(value)
            ? selected.filter((candidate) => candidate !== value)
            : [...selected, value];
        searchForm.setValue(field, next, { shouldDirty: true });
    };

    return (
        <section aria-label="阅读流" className="flex flex-col gap-5">
            <div className="flex flex-col gap-4 pb-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                    <h2 className="font-display text-2xl font-semibold tracking-tight">
                        Story Feed
                    </h2>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                        {refreshing && <span>正在更新</span>}
                        {feed.length > 0 && <span>{feed.length} 篇内容</span>}
                        {onMarkPageRead && (
                            <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                disabled={markingPageRead || !hasUnreadOrUpdated}
                                onClick={() => void onMarkPageRead()}
                            >
                                {markingPageRead
                                    ? messages.readState.actions.marking
                                    : messages.readState.actions.markPageRead}
                            </Button>
                        )}
                    </div>
                </div>
                <form className="flex flex-col gap-[22px]" onSubmit={onSubmit}>
                    {/* 主搜索行：关键词框占据主要视觉份额，搜索按钮紧邻其右侧。
                        高度取当前 36px 的 1.25 倍；行距比筛选行宽出一档，让主次分明。 */}
                    <div className="flex items-center gap-2">
                        <Input
                            aria-label="搜索已保存内容"
                            className="h-[45px] max-w-[32rem] flex-1 text-[15px]"
                            placeholder="搜索标题或正文"
                            {...searchForm.register("text")}
                        />
                        <Button className="h-[45px] px-4" type="submit">
                            <Search data-icon="inline-start" />
                            搜索
                        </Button>
                    </div>
                    {/* 筛选行：时间区间在同一行内以「从 - 至」表达。 */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                        <div className="flex items-center gap-1.5">
                            <Input
                                aria-label="开始日期"
                                className="w-[11.5rem]"
                                type="date"
                                {...searchForm.register("publishedAfter")}
                            />
                            <span className="text-xs text-muted-foreground">至</span>
                            <Input
                                aria-label="结束日期"
                                className="w-[11.5rem]"
                                type="date"
                                {...searchForm.register("publishedBefore")}
                            />
                        </div>
                        <Input
                            aria-label="搜索作者"
                            className="w-[9rem]"
                            placeholder="作者或账号"
                            {...searchForm.register("author")}
                        />
                        <select
                            aria-label="搜索来源"
                            className="h-8 rounded-[var(--radius-control)] border border-input bg-background px-2 text-sm"
                            {...searchForm.register("sourceId")}
                        >
                            <option value="">全部来源</option>
                            {sources.map((source) => (
                                <option key={source.id} value={source.id}>
                                    {source.name}
                                </option>
                            ))}
                        </select>
                        <select
                            aria-label="媒体类型"
                            className="h-8 rounded-[var(--radius-control)] border border-input bg-background px-2 text-sm"
                            {...searchForm.register("contentKind")}
                        >
                            <option value="">全部媒体类型</option>
                            {Object.entries(CONTENT_KIND_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </select>
                        <select
                            aria-label="录入状态"
                            className="h-8 rounded-[var(--radius-control)] border border-input bg-background px-2 text-sm"
                            {...searchForm.register("assetStatus")}
                        >
                            <option value="">全部录入状态</option>
                            {Object.entries(ASSET_STATUS_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </select>
                        <select
                            aria-label={messages.readState.filterLabel}
                            className="h-8 rounded-[var(--radius-control)] border border-input bg-background px-2 text-sm"
                            {...searchForm.register("readStatus")}
                        >
                            <option value="">{messages.readState.filters.all}</option>
                            <option value="unread_or_updated">{messages.readState.filters.unread_or_updated}</option>
                            <option value="unread">{messages.readState.filters.unread}</option>
                            <option value="updated">{messages.readState.filters.updated}</option>
                            <option value="read">{messages.readState.filters.read}</option>
                        </select>
                    </div>
                    {(labels.length > 0 || topics.length > 0) && (
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                            {labels.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs text-muted-foreground">标签</span>
                                    {labels.map((label) => {
                                        const active = selectedLabelIds.includes(label.id);
                                        return (
                                            <button
                                                key={label.id}
                                                type="button"
                                                aria-pressed={active}
                                                aria-label={`按标签筛选 ${label.name}`}
                                                onClick={() => {
                                                    toggleSelection("labelIds", selectedLabelIds, label.id);
                                                }}
                                                className={active
                                                    ? "rounded-full border border-primary bg-primary/10 px-2.5 py-0.5 text-xs text-primary focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                                                    : "rounded-full border bg-card px-2.5 py-0.5 text-xs hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"}
                                            >
                                                {label.name}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                            {topics.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-xs text-muted-foreground">Topic</span>
                                    {topics.map((topic) => {
                                        const active = selectedTopicIds.includes(topic.id);
                                        return (
                                            <button
                                                key={topic.id}
                                                type="button"
                                                aria-pressed={active}
                                                aria-label={`按 Topic 筛选 ${topic.title}`}
                                                onClick={() => {
                                                    toggleSelection("topicIds", selectedTopicIds, topic.id);
                                                }}
                                                className={active
                                                    ? "rounded-full border border-primary bg-primary/10 px-2.5 py-0.5 text-xs text-primary focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                                                    : "rounded-full border bg-card px-2.5 py-0.5 text-xs hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"}
                                            >
                                                {topic.title}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                </form>
                {filterChips.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">当前筛选</span>
                        {filterChips.map((label) => (
                            <Badge key={label} variant="outline">
                                {label}
                            </Badge>
                        ))}
                        {onClearSearch && (
                            <Button size="xs" variant="ghost" onClick={onClearSearch}>
                                <X data-icon="inline-start" />
                                清除筛选
                            </Button>
                        )}
                    </div>
                )}
                {searchExtras && (
                    <div>{searchExtras}</div>
                )}
            </div>
            {loading && feed.length === 0 ? (
                <div role="status" className="flex flex-col gap-8 py-2">
                    <span className="sr-only">正在读取本地 Feed…</span>
                    {[0, 1, 2].map((index) => (
                        <div key={index} aria-hidden={true} className="flex flex-col gap-2.5">
                            <div className="h-3 w-44 rounded-full bg-muted" />
                            <div className="h-5 w-3/4 rounded-md bg-muted" />
                            <div className="h-3 w-full max-w-2xl rounded-full bg-muted" />
                            <div className="h-3 w-2/5 rounded-full bg-muted" />
                        </div>
                    ))}
                </div>
            ) : feed.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-[var(--radius-panel)] bg-[color-mix(in_srgb,var(--foreground)_4%,var(--background))] px-6 py-16 text-center">
                    <p className="font-display text-lg font-semibold">今天还没有可读的内容</p>
                    <p className="max-w-sm text-sm leading-6 text-muted-foreground">
                        暂无已保存内容，请先创建来源并触发录入。
                    </p>
                </div>
            ) : (
                <div className="flex flex-col">
                    {feed.map((item) => {
                        const dateLabel = formatFeedDate(item.publishedAt);
                        const opening = openingStoryId === item.storyId;
                        const openStory = (): void => {
                            // aria-disabled 保留焦点但不拦截键盘触发，这里守住重复请求。
                            if (opening) {
                                return;
                            }
                            void onOpenStory(item.storyId);
                        };
                        // key 必须是条目身份：同一 Story 可以有多张成员卡片同时出现在 Feed 里
                        // （ADR-0022 决定 4/6 只标记不折叠），storyId 重复会让 React 只认其中
                        // 一张，另一张的 DOM 节点不再受它管理，列表被替换后残留成"幽灵卡片"。
                        return (
                            <article
                                key={item.entryId}
                                className="mb-1 flex flex-col gap-2 rounded-[var(--radius-card)] bg-[color-mix(in_srgb,var(--foreground)_4%,var(--background))] px-4 py-4"
                            >
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                                    <Badge variant="secondary">{item.storyKind}</Badge>
                                    <ReadStateBadge readState={item.readState} />
                                    <span className="font-medium text-foreground/80">
                                        {item.sourceName}
                                    </span>
                                    {dateLabel && <span>{dateLabel}</span>}
                                    {item.assets.length > 0 && (
                                        <span>含 {item.assets.length} 个附件</span>
                                    )}
                                </div>
                                <h3 className="font-display text-lg font-semibold leading-snug tracking-tight">
                                    <button
                                        type="button"
                                        aria-disabled={opening}
                                        onClick={openStory}
                                        className="rounded-sm text-left transition-colors [transition-duration:var(--motion-fast,90ms)] hover:text-primary focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none aria-disabled:pointer-events-none aria-disabled:opacity-50"
                                    >
                                        {item.title}
                                    </button>
                                </h3>
                                <p className="line-clamp-3 max-w-3xl text-sm leading-6 text-muted-foreground">
                                    {toReadableExcerpt(item.summary)}
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        aria-disabled={opening}
                                        onClick={openStory}
                                        className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                                    >
                                        <ExternalLink data-icon="inline-start" />
                                        打开 Story
                                    </Button>
                                    {onToggleReadState && (() => {
                                        const status = item.readState?.status;
                                        const isRead = status === "read";
                                        const toggling = togglingStoryIds?.has(item.storyId) ?? false;
                                        const label = isRead
                                            ? messages.readState.actions.markUnread
                                            : status === "updated"
                                                ? messages.readState.actions.markCurrentRead
                                                : messages.readState.actions.markRead;
                                        return (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                disabled={toggling}
                                                onClick={() => void onToggleReadState(item.storyId, !isRead)}
                                            >
                                                {toggling ? messages.readState.actions.marking : label}
                                            </Button>
                                        );
                                    })()}
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
            {nextCursor && !loading && (
                <div className="flex justify-center pt-2">
                    <Button
                        variant="outline"
                        disabled={loadingMore}
                        onClick={() => void onLoadMore()}
                    >
                        {loadingMore ? "正在加载…" : "加载更多"}
                    </Button>
                </div>
            )}
        </section>
    );
}
