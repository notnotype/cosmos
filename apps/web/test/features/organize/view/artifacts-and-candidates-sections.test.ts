import {
    deepReadArtifactListItemSchema,
    storyAgentCandidateListItemSchema,
    type DeepReadArtifactListItem,
    type StoryAgentCandidateListItem,
} from "@cosmos/api-views";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/shell/live-provider", () => ({
    useLiveTopic: vi.fn(),
}));

import type { OrganizeClient } from "@/features/organize/model/organize-client";
import {
    ArtifactsSection,
    ArtifactsSectionContent,
    loadArtifactList,
    pinArtifactToBoard,
} from "@/features/organize/view/sections/artifacts-section";
import {
    CandidatesSection,
    CandidatesSectionContent,
    decideCandidateItem,
    isCandidateAcceptDisabled,
    loadCandidateList,
} from "@/features/organize/view/sections/candidates-section";
import { useLiveTopic } from "@/shared/shell/live-provider";
import { ToastProvider } from "@/shared/ui/toast";

const CONTENT_HASH = "a".repeat(64);

function makeArtifactItem(
    overrides: Partial<DeepReadArtifactListItem> = {},
): DeepReadArtifactListItem {
    return deepReadArtifactListItemSchema.parse({
        artifactId: "artifact-1",
        storyId: "story 1",
        storyTitle: "测试 Story 标题",
        kind: "story-deep-read",
        activeRunId: null,
        activeStatus: null,
        revisionCount: 2,
        latest: {
            artifactId: "artifact-1",
            storyId: "story 1",
            workflowRunId: "run-2",
            revision: 2,
            headline: "深入报告标题",
            producer: "agent",
            producerVersion: "1",
            provider: "provider-a",
            model: "model-a",
            createdAt: "2026-12-01T00:00:00.000Z",
            contentHash: CONTENT_HASH,
            sourceStatus: "current",
        },
        updatedAt: "2026-12-01T00:00:00.000Z",
        ...overrides,
    });
}

function makeCandidateItem(
    overrides: {
        id?: string;
        status?: "pending" | "accepted" | "rejected";
        sourceStatus?: "current" | "superseded" | "unavailable";
        task?: "story.summarize" | "story.extract-relations" | "story.review-content-quality";
    } = {},
): StoryAgentCandidateListItem {
    const task = overrides.task ?? "story.summarize";
    const proposal =
        task === "story.summarize"
            ? {
                  task,
                  title: "建议的新标题",
                  summary: "这是一段建议的摘要预览。",
                  keyFacts: [],
              }
            : task === "story.extract-relations"
              ? {
                    task,
                    relations: [
                        {
                            sourceEntryId: "entry-1",
                            targetEntryId: "entry-2",
                            type: "duplicate_of",
                            reason: "证据一致",
                            evidence: [],
                        },
                    ],
                }
              : {
                    task,
                    findings: [
                        {
                            severity: "warning",
                            message: "缺少关键出处",
                            evidence: [],
                        },
                    ],
                };

    return storyAgentCandidateListItemSchema.parse({
        status: overrides.status ?? "pending",
        ...(overrides.sourceStatus ? { sourceStatus: overrides.sourceStatus } : {}),
        storyTitle: "关联内容标题",
        candidate: {
            id: overrides.id ?? "candidate-1",
            storyId: "story-1",
            storyRevisionId: "rev-1",
            producer: "agent",
            producerVersion: "agent@1",
            provider: "provider-a",
            model: "model-a",
            inputSources: [],
            confidence: null,
            proposal,
            createdAt: "2026-12-01T00:00:00.000Z",
        },
    });
}

function mockOrganizeClient(
    overrides: Partial<OrganizeClient> = {},
): OrganizeClient {
    return {
        listAnnotations: vi.fn(),
        deleteAnnotation: vi.fn(),
        listCollections: vi.fn(),
        collection: vi.fn(),
        createCollection: vi.fn(),
        deleteCollection: vi.fn(),
        removeCollectionItem: vi.fn(),
        updateCollection: vi.fn(),
        listFavorites: vi.fn(),
        unsetFavorite: vi.fn(),
        listLabels: vi.fn(),
        label: vi.fn(),
        createLabel: vi.fn(),
        deleteLabel: vi.fn(),
        updateLabel: vi.fn(),
        listSavedViews: vi.fn(),
        deleteSavedView: vi.fn(),
        listDeepReadArtifacts: vi.fn(),
        listStoryAgentCandidatesGlobal: vi.fn(),
        decideStoryAgentCandidate: vi.fn(),
        ensureDefaultBoard: vi.fn(),
        pinSpotlight: vi.fn(),
        ...overrides,
    };
}

describe("ArtifactsSection", () => {
    it("subscribes to artifacts live topic and renders loading state initially", () => {
        const client = mockOrganizeClient();
        const html = renderToStaticMarkup(
            createElement(ToastProvider, {}, createElement(ArtifactsSection, { client })),
        );

        expect(html).toContain("正在读取…");
        expect(useLiveTopic).toHaveBeenCalledWith("artifacts", expect.any(Function));
    });

    it("renders empty and error states", () => {
        const emptyHtml = renderToStaticMarkup(
            createElement(ArtifactsSectionContent, {
                items: [],
                loading: false,
                error: null,
                notice: null,
                pinningId: null,
                onPin: vi.fn(),
            }),
        );
        expect(emptyHtml).toContain("还没有深入阅读报告");

        const errorHtml = renderToStaticMarkup(
            createElement(ArtifactsSectionContent, {
                items: [],
                loading: false,
                error: "读取深入阅读报告失败：网络错误",
                notice: null,
                pinningId: null,
                onPin: vi.fn(),
            }),
        );
        expect(errorHtml).toContain("读取深入阅读报告失败：网络错误");
    });

    it("renders artifact metadata, report anchor href, and conditional pin button", () => {
        const ready = makeArtifactItem({ activeStatus: "running" });
        const pendingOnly = makeArtifactItem({
            artifactId: "artifact-2",
            storyId: "story-2",
            storyTitle: "待生成 Story",
            activeRunId: "run-3",
            activeStatus: "queued",
            revisionCount: 0,
            latest: null,
        });

        const html = renderToStaticMarkup(
            createElement(ArtifactsSectionContent, {
                items: [ready, pendingOnly],
                loading: false,
                error: null,
                notice: { kind: "success", text: "已固定到看板热点区" },
                pinningId: null,
                onPin: vi.fn(),
            }),
        );

        expect(html).toContain("深入报告标题");
        expect(html).toContain("v2");
        expect(html).toContain("provider-a · model-a");
        expect(html).toContain("生成中");
        expect(html).toContain('href="/stories/story%201#story-deep-read"');
        expect(html).toContain("打开报告");
        expect(html).toContain("固定到看板");
        expect(html).toContain("待生成 Story");
        expect(html).toContain("尚未生成完成");
        expect(html).toContain("已固定到看板热点区");
        expect(html.match(/固定到看板</g)).toHaveLength(1);
    });

    it("loads artifacts and pins an artifact to the default board spotlight", async () => {
        const listDeepReadArtifacts = vi.fn().mockResolvedValue({ items: [makeArtifactItem()] });
        const ensureDefaultBoard = vi.fn().mockResolvedValue({ id: "board-default" });
        const pinSpotlight = vi.fn().mockResolvedValue({ id: "placement-1" });
        const client = mockOrganizeClient({
            listDeepReadArtifacts,
            ensureDefaultBoard,
            pinSpotlight,
        });

        const items = await loadArtifactList(client);
        expect(items).toHaveLength(1);
        expect(listDeepReadArtifacts).toHaveBeenCalledWith({ limit: 50 });

        await pinArtifactToBoard(client, "artifact-1");
        expect(ensureDefaultBoard).toHaveBeenCalledOnce();
        expect(pinSpotlight).toHaveBeenCalledWith({
            boardId: "board-default",
            targetType: "artifact",
            targetId: "artifact-1",
        });
    });
});

describe("CandidatesSection", () => {
    it("subscribes to candidates live topic and renders filter buttons and loading state initially", () => {
        const client = mockOrganizeClient();
        const html = renderToStaticMarkup(
            createElement(ToastProvider, {}, createElement(CandidatesSection, { client })),
        );

        expect(html).toContain("待审");
        expect(html).toContain("已接受");
        expect(html).toContain("已拒绝");
        expect(html).toContain("全部");
        expect(html).toContain("正在读取…");
        expect(useLiveTopic).toHaveBeenCalledWith("candidates", expect.any(Function));
    });

    it("loads pending by default and omits status when filter is all", async () => {
        const listStoryAgentCandidatesGlobal = vi.fn().mockResolvedValue({ items: [] });
        const client = mockOrganizeClient({ listStoryAgentCandidatesGlobal });

        await loadCandidateList(client, "pending");
        expect(listStoryAgentCandidatesGlobal).toHaveBeenLastCalledWith({
            status: "pending",
            limit: 50,
        });

        await loadCandidateList(client, "accepted");
        expect(listStoryAgentCandidatesGlobal).toHaveBeenLastCalledWith({
            status: "accepted",
            limit: 50,
        });

        await loadCandidateList(client, "all");
        expect(listStoryAgentCandidatesGlobal).toHaveBeenLastCalledWith({
            limit: 50,
        });
    });

    it("calls decideStoryAgentCandidate for accept and reject", async () => {
        const decideStoryAgentCandidate = vi.fn().mockResolvedValue(makeCandidateItem());
        const client = mockOrganizeClient({ decideStoryAgentCandidate });

        await decideCandidateItem(client, "candidate-1", "accept");
        expect(decideStoryAgentCandidate).toHaveBeenNthCalledWith(1, "candidate-1", "accept");

        await decideCandidateItem(client, "candidate-1", "reject");
        expect(decideStoryAgentCandidate).toHaveBeenNthCalledWith(2, "candidate-1", "reject");
    });

    it("disables accept for superseded sources and quality review candidates", () => {
        const currentSummary = makeCandidateItem({ sourceStatus: "current" });
        const supersededSummary = makeCandidateItem({ sourceStatus: "superseded" });
        const qualityReview = makeCandidateItem({ task: "story.review-content-quality" });
        const relations = makeCandidateItem({ task: "story.extract-relations" });

        expect(isCandidateAcceptDisabled(currentSummary, null)).toBe(false);
        expect(isCandidateAcceptDisabled(currentSummary, currentSummary.candidate.id)).toBe(true);
        expect(isCandidateAcceptDisabled(supersededSummary, null)).toBe(true);
        expect(isCandidateAcceptDisabled(qualityReview, null)).toBe(true);

        const html = renderToStaticMarkup(
            createElement(CandidatesSectionContent, {
                items: [supersededSummary, qualityReview, relations],
                loading: false,
                error: null,
                notice: null,
                filter: "pending",
                decidingId: null,
                onFilterChange: vi.fn(),
                onDecide: vi.fn(),
            }),
        );

        expect(html).toContain('href="/stories/story-1"');
        expect(html).toContain("关联内容标题");
        expect(html).toContain("查看内容");
        expect(html).toContain("建议的新标题");
        expect(html).toContain("建议 1 条来源关系");
        expect(html).toContain("发现 1 条质量提示");
        expect(html).toContain("质量检查供阅读参考，不可直接接受。");
        expect(html).toContain("来源已更新或暂不可用，请打开内容重新验证后再接受。");
        expect(html).toContain("disabled");
    });
});
