import {
    boardBlockSchema,
    deepReadArtifactListItemSchema,
    HttpCosmosClient,
    spotlightPlacementSchema,
    type DeepReadArtifactListItem,
    type SpotlightPlacement,
} from "@cosmos/api-views";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
    BoardArtifactListView,
    BoardBlockContent,
    BoardSpotlightBlock,
    BoardSpotlightView,
} from "@/features/board/view/board-view/blocks";
import { BLOCK_TYPE_OPTIONS, blockTypeLabel } from "@/features/board/view/board-view/shared";
import { messages } from "@/shared/copy/messages";

const CONTENT_HASH = "a".repeat(64);
const TIMESTAMP = "2026-12-01T00:00:00.000Z";

function artifactItem(overrides: Partial<DeepReadArtifactListItem> = {}): DeepReadArtifactListItem {
    return deepReadArtifactListItemSchema.parse({
        artifactId: "artifact-1",
        storyId: "story-1",
        storyTitle: "原始 Story 标题",
        kind: "story-deep-read",
        activeRunId: null,
        activeStatus: null,
        revisionCount: 2,
        latest: {
            artifactId: "artifact-1",
            storyId: "story-1",
            workflowRunId: "run-1",
            revision: 2,
            headline: "深入阅读报告主标题",
            producer: "agent",
            producerVersion: "1",
            provider: "lab-provider",
            model: "lab-model",
            createdAt: TIMESTAMP,
            contentHash: CONTENT_HASH,
            sourceStatus: "current",
        },
        updatedAt: TIMESTAMP,
        ...overrides,
    });
}

function placementItem(overrides: Partial<SpotlightPlacement> = {}): SpotlightPlacement {
    return spotlightPlacementSchema.parse({
        id: "placement-1",
        boardId: "board-1",
        targetType: "artifact",
        targetId: "artifact-1",
        source: "manual",
        reason: null,
        actor: null,
        expiresAt: null,
        targetTitle: "固定深入阅读报告",
        targetStoryId: "story-1",
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        ...overrides,
    });
}

function stubBoardClient() {
    return Object.assign(new HttpCosmosClient({ baseUrl: "" }), {
        listDeepReadArtifacts: vi.fn(async () => ({ items: [] })),
        listSpotlightPlacements: vi.fn(async () => ({ items: [] })),
        unpinSpotlight: vi.fn(async () => ({ ok: true })),
    });
}

function collectButtons(node: ReactNode, out: ReactElement<{ onClick?: () => void; children?: ReactNode }>[] = []): typeof out {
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

describe("board artifact-list block and shared metadata", () => {
    it("registers artifact-list option and label from home copy", () => {
        expect(BLOCK_TYPE_OPTIONS).toContain("artifact-list");
        expect(blockTypeLabel("artifact-list")).toBe(messages.home.blocks.artifactListLabel);
    });

    it("renders loading placeholder when BoardBlockContent receives artifact-list", () => {
        const block = boardBlockSchema.parse({
            id: "block-1",
            sectionId: "section-1",
            type: "artifact-list",
            config: { limit: 5 },
            position: 0,
            visible: true,
            createdAt: TIMESTAMP,
            updatedAt: TIMESTAMP,
        });
        const html = renderToStaticMarkup(createElement(BoardBlockContent, {
            block,
            client: stubBoardClient(),
            boardId: "board-1",
            planListSlot: null,
            savedViews: [],
            topics: [],
            openingTopicId: null,
            onOpenTopic: vi.fn(),
            onOpenStory: vi.fn(),
            onOpenArtifact: vi.fn(),
            refreshToken: 0,
        }));
        expect(html).toContain(messages.home.blocks.artifactListLoading);
    });

    it("renders empty and error states for artifact-list view", () => {
        const emptyHtml = renderToStaticMarkup(createElement(BoardArtifactListView, {
            state: "loaded",
            items: [],
            onOpenStory: vi.fn(),
        }));
        expect(emptyHtml).toContain(messages.home.blocks.artifactListEmpty);

        const errorHtml = renderToStaticMarkup(createElement(BoardArtifactListView, {
            state: "error",
            items: [],
            onOpenStory: vi.fn(),
        }));
        expect(errorHtml).toContain(messages.home.blocks.artifactListError);
    });

    it("renders headline, version, generating badge and invokes onOpenArtifact or fallback onOpenStory", () => {
        const items = [
            artifactItem({ activeRunId: "run-2", activeStatus: "running" }),
            artifactItem({
                artifactId: "artifact-2",
                storyId: "story-2",
                storyTitle: "仅生成中 Story",
                latest: null,
                revisionCount: 0,
                activeRunId: "run-3",
                activeStatus: "queued",
            }),
        ];

        const html = renderToStaticMarkup(createElement(BoardArtifactListView, {
            state: "loaded",
            items,
            onOpenStory: vi.fn(),
            onOpenArtifact: vi.fn(),
        }));
        expect(html).toContain("深入阅读报告主标题");
        expect(html).toContain("原始 Story 标题");
        expect(html).toContain("v2");
        expect(html).toContain(messages.home.blocks.artifactListGenerating);
        expect(html).toContain("仅生成中 Story");

        const onOpenArtifact = vi.fn();
        const onOpenStory = vi.fn();
        const buttons = collectButtons(BoardArtifactListView({
            state: "loaded",
            items,
            onOpenStory,
            onOpenArtifact,
        }));
        expect(buttons).toHaveLength(2);
        buttons[0]?.props.onClick?.();
        expect(onOpenArtifact).toHaveBeenCalledWith("story-1");
        expect(onOpenStory).not.toHaveBeenCalled();

        const fallbackButtons = collectButtons(BoardArtifactListView({
            state: "loaded",
            items,
            onOpenStory,
        }));
        fallbackButtons[1]?.props.onClick?.();
        expect(onOpenStory).toHaveBeenCalledWith("story-2");
    });
});

describe("board spotlight artifact target", () => {
    it("renders initial loading placeholder for BoardSpotlightBlock", () => {
        const html = renderToStaticMarkup(createElement(BoardSpotlightBlock, {
            client: stubBoardClient(),
            boardId: "board-1",
            onOpenStory: vi.fn(),
            onOpenTopic: vi.fn(),
            onOpenArtifact: vi.fn(),
            refreshToken: 0,
        }));
        expect(html).toContain("正在读取固定内容…");
    });

    it("renders artifact badge and title, and opens targetStoryId when present", () => {
        const placements = [
            placementItem(),
            placementItem({
                id: "placement-story",
                targetType: "story",
                targetId: "story-9",
                targetTitle: "普通 Story",
                targetStoryId: null,
            }),
            placementItem({
                id: "placement-topic",
                targetType: "topic",
                targetId: "topic-9",
                targetTitle: "专题 Topic",
                targetStoryId: null,
            }),
        ];
        const html = renderToStaticMarkup(createElement(BoardSpotlightView, {
            state: "loaded",
            placements,
            onOpenStory: vi.fn(),
            onOpenTopic: vi.fn(),
            onOpenArtifact: vi.fn(),
            onUnpin: vi.fn(),
        }));
        expect(html).toContain(messages.home.spotlight.artifactBadge);
        expect(html).toContain("固定深入阅读报告");
        expect(html).toContain("Story");
        expect(html).toContain("Topic");

        const onOpenArtifact = vi.fn();
        const onOpenStory = vi.fn();
        const onOpenTopic = vi.fn();
        const buttons = collectButtons(BoardSpotlightView({
            state: "loaded",
            placements,
            onOpenStory,
            onOpenTopic,
            onOpenArtifact,
            onUnpin: vi.fn(),
        }));
        // First button opens artifact; second button is the unpin button (from Button component, not native <button> element)
        buttons[0]?.props.onClick?.();
        expect(onOpenArtifact).toHaveBeenCalledWith("story-1");
        expect(onOpenStory).not.toHaveBeenCalled();

        buttons[1]?.props.onClick?.();
        expect(onOpenStory).toHaveBeenCalledWith("story-9");

        buttons[2]?.props.onClick?.();
        expect(onOpenTopic).toHaveBeenCalledWith("topic-9");
    });

    it("degrades safely without clickable open button or handler invocation when targetStoryId is missing", () => {
        const missingStoryTarget = placementItem({
            id: "placement-missing-story",
            targetStoryId: null,
            targetTitle: "缺少来源的报告",
        });
        const onOpenArtifact = vi.fn();
        const onOpenStory = vi.fn();
        const onOpenTopic = vi.fn();
        const tree = BoardSpotlightView({
            state: "loaded",
            placements: [missingStoryTarget],
            onOpenStory,
            onOpenTopic,
            onOpenArtifact,
            onUnpin: vi.fn(),
        });
        const html = renderToStaticMarkup(tree);
        expect(html).toContain(messages.home.spotlight.artifactBadge);
        expect(html).toContain("缺少来源的报告");
        // No native <button> open trigger rendered when targetStoryId is absent
        expect(collectButtons(tree)).toHaveLength(0);
        expect(onOpenArtifact).not.toHaveBeenCalled();
        expect(onOpenStory).not.toHaveBeenCalled();
        expect(onOpenTopic).not.toHaveBeenCalled();
    });
});
