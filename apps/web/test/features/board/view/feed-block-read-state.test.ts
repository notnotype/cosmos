import {
    boardBlockSchema,
    feedItemSchema,
    feedPageSchema,
    HttpCosmosClient,
    savedViewSchema,
    searchPageSchema,
    type FeedItem,
    type SavedView,
    type StoryReadStatus,
} from "@cosmos/api-views";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
    BoardBlockContent,
    BoardFeedView,
    fetchBoardFeedItems,
    resolveFeedBlockReadStatus,
} from "@/features/board/view/board-view/blocks";
import { messages } from "@/shared/copy/messages";

const TIMESTAMP = "2026-12-02T00:00:00.000Z";

function makeSavedView(overrides: Partial<SavedView> = {}): SavedView {
    return savedViewSchema.parse({
        id: "view-1",
        name: "待读视图",
        text: "ai",
        sourceId: null,
        publishedAfter: null,
        publishedBefore: null,
        labelIds: [],
        topicIds: [],
        readStatus: "unread_or_updated",
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        ...overrides,
    });
}

function makeFeedItem(storyId: string, status: StoryReadStatus): FeedItem {
    return feedItemSchema.parse({
        storyId,
        storyKind: "document",
        title: `Board Story ${storyId}`,
        summary: "Summary",
        entryId: `entry-${storyId}`,
        sourceId: "source-1",
        sourceName: "Board Source",
        sourceKind: "rss",
        revisionId: `rev-${storyId}`,
        publishedAt: TIMESTAMP,
        assets: [],
        readState: {
            storyId,
            status,
            lastSeenRevisionId: status === "unread" ? null : `rev-${storyId}`,
            updatedSinceLastSeen: status === "updated",
            lastSeenAt: status === "unread" ? null : TIMESTAMP,
        },
    });
}

function collectButtons(
    node: ReactNode,
    out: ReactElement<{ onClick?: () => void; children?: ReactNode }>[] = [],
): typeof out {
    if (Array.isArray(node)) {
        for (const item of node) {
            collectButtons(item, out);
        }
        return out;
    }
    if (!isValidElement(node)) {
        return out;
    }
    const element = node as ReactElement<{ onClick?: () => void; children?: ReactNode }>;
    if (element.type === "button") {
        out.push(element);
    }
    if (element.props.children !== undefined) {
        collectButtons(element.props.children, out);
    }
    return out;
}

describe("BoardFeedBlock read state", () => {
    it("forwards block readStatus to client.feed when unbound", async () => {
        const feed = vi.fn(async () => feedPageSchema.parse({ items: [], nextCursor: null }));
        const search = vi.fn(async () => searchPageSchema.parse({ items: [], nextCursor: null }));
        const client = Object.assign(new HttpCosmosClient({ baseUrl: "" }), { feed, search });

        await fetchBoardFeedItems(client, {
            savedView: null,
            readStatus: "unread",
            limit: 5,
        });

        expect(feed).toHaveBeenCalledWith({ limit: 5, readStatus: "unread" });
        expect(search).not.toHaveBeenCalled();
    });

    it("inherits savedView.readStatus and lets block readStatus override it", async () => {
        const feed = vi.fn(async () => feedPageSchema.parse({ items: [], nextCursor: null }));
        const search = vi.fn(async () => searchPageSchema.parse({ items: [], nextCursor: null }));
        const client = Object.assign(new HttpCosmosClient({ baseUrl: "" }), { feed, search });
        const savedView = makeSavedView({ readStatus: "unread_or_updated" });

        expect(resolveFeedBlockReadStatus(undefined, savedView)).toBe("unread_or_updated");
        await fetchBoardFeedItems(client, { savedView, limit: 8 });
        expect(search).toHaveBeenLastCalledWith(
            expect.objectContaining({
                text: "ai",
                readStatus: "unread_or_updated",
                limit: 8,
            }),
        );

        expect(resolveFeedBlockReadStatus("read", savedView)).toBe("read");
        await fetchBoardFeedItems(client, { savedView, readStatus: "read", limit: 8 });
        expect(search).toHaveBeenLastCalledWith(
            expect.objectContaining({
                text: "ai",
                readStatus: "read",
                limit: 8,
            }),
        );
        expect(feed).not.toHaveBeenCalled();
    });

    it("renders ReadStateBadge with hideWhenRead and dispatches onOpenStory", () => {
        const items = [
            makeFeedItem("s-unread", "unread"),
            makeFeedItem("s-updated", "updated"),
            makeFeedItem("s-read", "read"),
        ];
        const html = renderToStaticMarkup(createElement(BoardFeedView, {
            state: "loaded",
            items,
            savedView: null,
            onOpenStory: vi.fn(),
        }));

        expect(html).toContain('data-read-status="unread"');
        expect(html).toContain(messages.readState.statuses.unread);
        expect(html).toContain('data-read-status="updated"');
        expect(html).toContain(messages.readState.statuses.updated);
        expect(html).not.toContain('data-read-status="read"');
        expect(html).not.toContain(`>${messages.readState.statuses.read}<`);

        const onOpenStory = vi.fn();
        const buttons = collectButtons(BoardFeedView({
            state: "loaded",
            items,
            savedView: null,
            onOpenStory,
        }));
        expect(buttons).toHaveLength(3);
        buttons[0]?.props.onClick?.();
        expect(onOpenStory).toHaveBeenCalledWith("s-unread");
    });

    it("renders BoardBlockContent for feed block configured with readStatus", () => {
        const block = boardBlockSchema.parse({
            id: "block-feed-1",
            sectionId: "section-1",
            type: "feed",
            config: { readStatus: "unread_or_updated", limit: 5 },
            position: 0,
            visible: true,
            createdAt: TIMESTAMP,
            updatedAt: TIMESTAMP,
        });
        const client = new HttpCosmosClient({ baseUrl: "" });
        const html = renderToStaticMarkup(createElement(BoardBlockContent, {
            block,
            client,
            boardId: "board-1",
            planListSlot: null,
            savedViews: [],
            topics: [],
            openingTopicId: null,
            onOpenTopic: vi.fn(),
            onOpenStory: vi.fn(),
            refreshToken: 0,
        }));
        expect(html).toContain("正在读取内容流…");
    });
});
