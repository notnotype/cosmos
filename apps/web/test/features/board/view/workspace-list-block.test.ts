import {
    boardBlockSchema,
    HttpCosmosClient,
    spotlightPlacementSchema,
    workspaceSummarySchema,
    type SpotlightPlacement,
    type WorkspaceSummary,
} from "@cosmos/api-views";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
    BoardBlockContent,
    BoardSpotlightView,
} from "@/features/board/view/board-view/blocks";
import { BLOCK_TYPE_OPTIONS, blockTypeLabel } from "@/features/board/view/board-view/shared";
import {
    BoardWorkspaceListBlock,
    BoardWorkspaceListView,
} from "@/features/board/view/board-view/workspace-list-block";
import { messages } from "@/shared/copy/messages";

const TIMESTAMP = "2026-12-01T00:00:00.000Z";

function workspaceItem(overrides: Partial<WorkspaceSummary> = {}): WorkspaceSummary {
    return workspaceSummarySchema.parse({
        id: "ws-1",
        title: "AI 基础设施专题",
        description: "持续跟踪 GPU 与推理引擎演进",
        kind: "dossier",
        revision: 2,
        bindingCount: 3,
        freshness: "up_to_date",
        latestRevision: {
            id: "ws-rev-2",
            revision: 2,
            headline: "推理成本持续下降",
            producer: "agent",
            producerVersion: "1",
            provider: "lab-provider",
            model: "lab-model",
            workflowRunId: "run-2",
            createdAt: TIMESTAMP,
        },
        activeGeneration: null,
        refreshPolicy: null,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        ...overrides,
    });
}

function workspacePlacement(overrides: Partial<SpotlightPlacement> = {}): SpotlightPlacement {
    return spotlightPlacementSchema.parse({
        id: "placement-ws-1",
        boardId: "board-1",
        targetType: "workspace",
        targetId: "ws-1",
        source: "manual",
        reason: null,
        actor: null,
        expiresAt: null,
        targetTitle: "AI 基础设施专题",
        targetStoryId: null,
        createdAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
        ...overrides,
    });
}

function stubBoardClient() {
    return Object.assign(new HttpCosmosClient({ baseUrl: "" }), {
        listWorkspaces: vi.fn(async () => ({ items: [] })),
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

describe("board workspace-list block and shared metadata", () => {
    it("registers workspace-list option and label from home copy", () => {
        expect(BLOCK_TYPE_OPTIONS).toContain("workspace-list");
        expect(blockTypeLabel("workspace-list")).toBe(messages.home.blocks.workspaceListLabel);
    });

    it("renders loading placeholder when BoardBlockContent receives workspace-list", () => {
        const block = boardBlockSchema.parse({
            id: "block-ws-1",
            sectionId: "section-1",
            type: "workspace-list",
            config: { limit: 6 },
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
            onOpenWorkspace: vi.fn(),
            refreshToken: 0,
        }));
        expect(html).toContain(messages.home.blocks.workspaceListLoading);
    });

    it("renders initial loading placeholder for BoardWorkspaceListBlock", () => {
        const html = renderToStaticMarkup(createElement(BoardWorkspaceListBlock, {
            client: stubBoardClient(),
            limit: 6,
            refreshToken: 0,
            onOpenWorkspace: vi.fn(),
        }));
        expect(html).toContain(messages.home.blocks.workspaceListLoading);
    });

    it("renders empty and error states for workspace-list view", () => {
        const emptyHtml = renderToStaticMarkup(createElement(BoardWorkspaceListView, {
            state: "loaded",
            items: [],
            onOpenWorkspace: vi.fn(),
        }));
        expect(emptyHtml).toContain(messages.home.blocks.workspaceListEmpty);

        const errorHtml = renderToStaticMarkup(createElement(BoardWorkspaceListView, {
            state: "error",
            items: [],
            onOpenWorkspace: vi.fn(),
        }));
        expect(errorHtml).toContain(messages.home.blocks.workspaceListError);
    });

    it("renders title, kind, freshness, version, generating badge and calls onOpenWorkspace", () => {
        const items = [
            workspaceItem({
                activeGeneration: {
                    runId: "run-active",
                    workspaceId: "ws-1",
                    status: "running",
                    modelId: "model-1",
                    publishedRevision: null,
                    provider: null,
                    model: null,
                    errorCode: null,
                    createdAt: TIMESTAMP,
                    updatedAt: TIMESTAMP,
                },
            }),
            workspaceItem({
                id: "ws-2",
                title: "系统设计学习计划",
                kind: "learning",
                freshness: "never_generated",
                latestRevision: null,
                activeGeneration: {
                    runId: "run-queued",
                    workspaceId: "ws-2",
                    status: "queued",
                    modelId: "model-1",
                    publishedRevision: null,
                    provider: null,
                    model: null,
                    errorCode: null,
                    createdAt: TIMESTAMP,
                    updatedAt: TIMESTAMP,
                },
            }),
        ];

        const html = renderToStaticMarkup(createElement(BoardWorkspaceListView, {
            state: "loaded",
            items,
            onOpenWorkspace: vi.fn(),
        }));
        expect(html).toContain("AI 基础设施专题");
        expect(html).toContain(messages.workspaces.kinds.dossier);
        expect(html).toContain(messages.workspaces.freshness.up_to_date);
        expect(html).toContain(messages.home.blocks.workspaceListVersion(2));
        expect(html).toContain(messages.home.blocks.workspaceListGenerating);
        expect(html).toContain("系统设计学习计划");
        expect(html).toContain(messages.workspaces.kinds.learning);
        expect(html).toContain(messages.workspaces.freshness.never_generated);

        const onOpenWorkspace = vi.fn();
        const buttons = collectButtons(BoardWorkspaceListView({
            state: "loaded",
            items,
            onOpenWorkspace,
        }));
        expect(buttons).toHaveLength(2);
        buttons[0]?.props.onClick?.();
        expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
        buttons[1]?.props.onClick?.();
        expect(onOpenWorkspace).toHaveBeenCalledWith("ws-2");
    });

    it("renders custom workspace as card and badge only without any iframe", () => {
        const html = renderToStaticMarkup(createElement(BoardWorkspaceListView, {
            state: "loaded",
            items: [
                workspaceItem({
                    id: "ws-custom-1",
                    title: "交互式信号追踪页",
                    kind: "custom",
                    freshness: "up_to_date",
                    latestRevision: {
                        id: "ws-rev-custom-1",
                        revision: 1,
                        renderMode: "custom_html",
                        headline: "Custom Headline",
                        producer: "agent",
                        producerVersion: "1",
                        provider: "lab-provider",
                        model: "lab-model",
                        workflowRunId: "run-custom-1",
                        createdAt: TIMESTAMP,
                    },
                }),
            ],
            onOpenWorkspace: vi.fn(),
        }));

        expect(html).toContain("交互式信号追踪页");
        expect(html).toContain(messages.workspaces.kinds.custom);
        expect(html).toContain(messages.home.blocks.workspaceListVersion(1));
        expect(html).not.toContain("<iframe");
    });
});

describe("board spotlight workspace target", () => {
    it("renders workspace badge and title, and invokes onOpenWorkspace on click", () => {
        const placements = [workspacePlacement()];
        const html = renderToStaticMarkup(createElement(BoardSpotlightView, {
            state: "loaded",
            placements,
            onOpenStory: vi.fn(),
            onOpenTopic: vi.fn(),
            onOpenWorkspace: vi.fn(),
            onUnpin: vi.fn(),
        }));
        expect(html).toContain(messages.home.spotlight.workspaceBadge);
        expect(html).toContain("AI 基础设施专题");

        const onOpenWorkspace = vi.fn();
        const buttons = collectButtons(BoardSpotlightView({
            state: "loaded",
            placements,
            onOpenStory: vi.fn(),
            onOpenTopic: vi.fn(),
            onOpenWorkspace,
            onUnpin: vi.fn(),
        }));
        expect(buttons).toHaveLength(1);
        buttons[0]?.props.onClick?.();
        expect(onOpenWorkspace).toHaveBeenCalledWith("ws-1");
    });
});
