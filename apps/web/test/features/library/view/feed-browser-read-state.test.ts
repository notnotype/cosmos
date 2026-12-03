import { feedItemSchema, type FeedItem, type StoryReadStatus } from "@cosmos/api-views";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UseFormReturn } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";

import { EMPTY_SEARCH_VALUES, searchSchema, type SearchFormValues } from "@/features/library/model/search-form";
import { FeedBrowser } from "@/features/library/view/feed-browser";
import { messages } from "@/shared/copy/messages";

const TIMESTAMP = "2026-12-02T00:00:00.000Z";

function makeFeedItem(
    storyId: string,
    status: StoryReadStatus,
    overrides: Partial<FeedItem> = {},
): FeedItem {
    return feedItemSchema.parse({
        storyId,
        storyKind: "document",
        title: `Story ${storyId}`,
        summary: `Summary for ${storyId}`,
        entryId: `entry-${storyId}`,
        sourceId: "source-1",
        sourceName: "Test Source",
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
        ...overrides,
    });
}

function stubSearchForm(
    values: SearchFormValues = EMPTY_SEARCH_VALUES,
): UseFormReturn<SearchFormValues> {
    return {
        watch: ((name?: keyof SearchFormValues) => (name ? values[name] : values)) as UseFormReturn<SearchFormValues>["watch"],
        register: ((name: keyof SearchFormValues) => ({
            name,
            onChange: vi.fn(),
            onBlur: vi.fn(),
            ref: vi.fn(),
        })) as unknown as UseFormReturn<SearchFormValues>["register"],
        setValue: vi.fn(),
    } as unknown as UseFormReturn<SearchFormValues>;
}

type ButtonProps = {
    children?: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
    type?: string;
};

function collectButtons(node: ReactNode, out: ReactElement<ButtonProps>[] = []): ReactElement<ButtonProps>[] {
    if (Array.isArray(node)) {
        for (const item of node) {
            collectButtons(item, out);
        }
        return out;
    }
    if (!isValidElement(node)) {
        return out;
    }
    const element = node as ReactElement<ButtonProps>;
    if (typeof element.props.onClick === "function" || element.props.disabled !== undefined) {
        out.push(element);
    }
    if (element.props.children !== undefined) {
        collectButtons(element.props.children, out);
    }
    return out;
}

function textContent(node: ReactNode): string {
    if (typeof node === "string" || typeof node === "number") {
        return String(node);
    }
    if (Array.isArray(node)) {
        return node.map(textContent).join("");
    }
    if (isValidElement<{ children?: ReactNode }>(node)) {
        return textContent(node.props.children);
    }
    return "";
}

describe("FeedBrowser read state", () => {
    it("parses and validates readStatus in searchSchema", () => {
        expect(searchSchema.parse({}).readStatus).toBe("");
        expect(EMPTY_SEARCH_VALUES.readStatus).toBe("");
        expect(searchSchema.parse({ readStatus: "unread_or_updated" }).readStatus).toBe("unread_or_updated");
        expect(searchSchema.safeParse({ readStatus: "archived" }).success).toBe(false);
    });

    it("renders read-status filter select, active filter chip, and status badges", () => {
        const feed = [
            makeFeedItem("s-unread", "unread"),
            makeFeedItem("s-updated", "updated"),
            makeFeedItem("s-read", "read"),
        ];
        const html = renderToStaticMarkup(createElement(FeedBrowser, {
            activeSearch: { readStatus: "unread_or_updated" },
            feed,
            loading: false,
            nextCursor: null,
            onLoadMore: vi.fn(async () => undefined),
            onOpenStory: vi.fn(async () => undefined),
            onSubmit: (event) => event.preventDefault(),
            onMarkPageRead: vi.fn(),
            onToggleReadState: vi.fn(),
            searchForm: stubSearchForm({ ...EMPTY_SEARCH_VALUES, readStatus: "unread_or_updated" }),
            sources: [],
        }));

        expect(html).toContain(`aria-label="${messages.readState.filterLabel}"`);
        expect(html).toContain(messages.readState.filters.all);
        expect(html).toContain(messages.readState.filters.unread_or_updated);
        expect(html).toContain(messages.readState.filterChip(messages.readState.filters.unread_or_updated));
        expect(html).toContain('data-read-status="unread"');
        expect(html).toContain('data-read-status="updated"');
        expect(html).toContain('data-read-status="read"');
        expect(html).toContain(messages.readState.statuses.unread);
        expect(html).toContain(messages.readState.statuses.updated);
        expect(html).toContain(messages.readState.statuses.read);
        expect(html).toContain(messages.readState.actions.markPageRead);
        expect(html).toContain(messages.readState.actions.markRead);
        expect(html).toContain(messages.readState.actions.markCurrentRead);
        expect(html).toContain(messages.readState.actions.markUnread);
    });

    it("wires quick toggle buttons and disables active toggling story", () => {
        const feed = [
            makeFeedItem("s-unread", "unread"),
            makeFeedItem("s-updated", "updated"),
            makeFeedItem("s-read", "read"),
        ];
        const onToggleReadState = vi.fn();
        const onMarkPageRead = vi.fn();
        const buttons = collectButtons(FeedBrowser({
            feed,
            loading: false,
            nextCursor: null,
            onLoadMore: vi.fn(async () => undefined),
            onOpenStory: vi.fn(async () => undefined),
            onSubmit: vi.fn(),
            onMarkPageRead,
            onToggleReadState,
            togglingStoryIds: new Set(["s-unread"]),
            searchForm: stubSearchForm(),
            sources: [],
        }));

        const markPageBtn = buttons.find((btn) => textContent(btn.props.children) === messages.readState.actions.markPageRead);
        expect(markPageBtn).toBeDefined();
        expect(markPageBtn?.props.disabled).toBe(false);
        markPageBtn?.props.onClick?.();
        expect(onMarkPageRead).toHaveBeenCalledTimes(1);

        const togglingBtn = buttons.find((btn) => textContent(btn.props.children) === messages.readState.actions.marking);
        expect(togglingBtn).toBeDefined();
        expect(togglingBtn?.props.disabled).toBe(true);

        const markCurrentBtn = buttons.find((btn) => textContent(btn.props.children) === messages.readState.actions.markCurrentRead);
        expect(markCurrentBtn).toBeDefined();
        markCurrentBtn?.props.onClick?.();
        expect(onToggleReadState).toHaveBeenCalledWith("s-updated", true);

        const markUnreadBtn = buttons.find((btn) => textContent(btn.props.children) === messages.readState.actions.markUnread);
        expect(markUnreadBtn).toBeDefined();
        markUnreadBtn?.props.onClick?.();
        expect(onToggleReadState).toHaveBeenCalledWith("s-read", false);
    });

    it("disables batch mark-page-read when all items are read or batch is in flight", () => {
        const allReadFeed = [makeFeedItem("s-read", "read")];
        const disabledWhenAllRead = collectButtons(FeedBrowser({
            feed: allReadFeed,
            loading: false,
            nextCursor: null,
            onLoadMore: vi.fn(async () => undefined),
            onOpenStory: vi.fn(async () => undefined),
            onSubmit: vi.fn(),
            onMarkPageRead: vi.fn(),
            searchForm: stubSearchForm(),
            sources: [],
        })).find((btn) => textContent(btn.props.children) === messages.readState.actions.markPageRead);
        expect(disabledWhenAllRead?.props.disabled).toBe(true);

        const busyFeed = [makeFeedItem("s-unread", "unread")];
        const disabledWhenBusy = collectButtons(FeedBrowser({
            feed: busyFeed,
            loading: false,
            nextCursor: null,
            onLoadMore: vi.fn(async () => undefined),
            onOpenStory: vi.fn(async () => undefined),
            onSubmit: vi.fn(),
            onMarkPageRead: vi.fn(),
            markingPageRead: true,
            searchForm: stubSearchForm(),
            sources: [],
        })).find((btn) => textContent(btn.props.children) === messages.readState.actions.marking);
        expect(disabledWhenBusy?.props.disabled).toBe(true);
    });
});
