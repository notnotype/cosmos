import {
    CosmosTransportError,
    storyAgentCandidateRecordSchema,
    storyAgentGenerationSchema,
    type AgentInvocationOutput,
    type StoryAgentCandidateRecordContract,
} from "@cosmos/api-views";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { StoryAgentCandidatePreview } from "@/features/story/view/story-panel/agent-candidates";
import { StoryAgentGenerationNotice } from "@/features/story/view/story-panel/story-agent-failure";
import { executeStoryAgentCancel, type GenerationClient } from "@/features/story/viewmodel/use-story-agent-generation";
const cost = { input: 0.12, output: 0.34, total: 0.46, currency: "EUR" };
function record(actualCost?: AgentInvocationOutput["cost"]): StoryAgentCandidateRecordContract {
    return storyAgentCandidateRecordSchema.parse({
        status: "pending",
        candidate: {
            id: "candidate-story-a", storyId: "story-a", storyRevisionId: "revision-a",
            producer: "agent", producerVersion: "agent@1", provider: "provider-a", model: "model-a",
            inputSources: [], confidence: null, createdAt: "2026-11-11T00:00:00.000Z",
            proposal: { task: "story.summarize", title: "候选标题", summary: "候选摘要", keyFacts: [] },
            ...(actualCost === undefined ? {} : { cost: actualCost }),
        },
    });
}
function render(value: StoryAgentCandidateRecordContract) {
    return renderToStaticMarkup(createElement(StoryAgentCandidatePreview, { record: value }));
}

describe("Story candidate persisted actual costs", () => {
    it("shows the successful candidate amount once alongside its proposal", () => {
        const html = render(record(cost));

        expect(html).toContain("候选标题");
        expect(html).toContain("候选摘要");
        expect(html.match(/实际成本/g)).toHaveLength(1);
        expect(html).toContain("0.46 EUR");
        expect(html).toContain("输入：0.12");
        expect(html).toContain("输出：0.34");
    });

    it("preserves a known zero cost without claiming the call is free", () => {
        const html = render(record({ input: 0, output: 0, total: 0, currency: "USD" }));

        expect(html).toContain("实际成本：0 USD");
        expect(html).toContain("输入：0");
        expect(html).toContain("输出：0");
        expect(html).not.toContain("免费");
    });

    it("hides cost digits for historical candidates with no persisted cost", () => {
        const html = render(record());

        expect(html).toContain("候选摘要");
        expect(html).not.toContain("实际成本");
        expect(html).not.toContain("USD");
        expect(html).not.toContain("免费");
    });

    it("displays the saved call cost after reloading candidate JSON without model pricing", () => {
        const loaded: unknown = JSON.parse(JSON.stringify(record(cost)));
        const html = render(storyAgentCandidateRecordSchema.parse(loaded));

        expect(html).toContain("0.46 EUR");
        expect(html).not.toContain("预估成本");
        expect(html).not.toContain("当前默认模型");
    });

    it("does not carry cost into a different candidate lacking cost", () => {
        expect(render(record(cost))).toContain("0.46 EUR");
        const other = record();
        other.candidate.id = "candidate-story-b";
        other.candidate.storyId = "story-b";
        const html = render(other);

        expect(html).not.toContain("0.46");
        expect(html).not.toContain("EUR");
        expect(html).not.toContain("实际成本");
    });
});

function findButtons(node: ReactNode): ReactElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>[] {
    if (Array.isArray(node)) return node.flatMap(findButtons);
    if (!isValidElement(node)) return [];
    const props = node.props as { children?: ReactNode; onClick?: () => void; disabled?: boolean };
    const matches = typeof props.onClick === "function" ? [node as ReactElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>] : [];
    return [...matches, ...findButtons(props.children)];
}

describe("Story agent generation cancellation", () => {
    it.each(["queued", "running"] as const)("renders cancel button in %s state and invokes onCancel", (status) => {
        const generation = storyAgentGenerationSchema.parse({
            runId: "run-agent-1",
            storyId: "story-a",
            task: "story.summarize",
            status,
            candidateId: null,
            errorCode: null,
        });
        const onCancel = vi.fn();
        const props = {
            generation,
            canRecover: false,
            recovering: false,
            onRecover: vi.fn(),
            canCancel: true,
            cancelling: false,
            onCancel,
        };
        const html = renderToStaticMarkup(createElement(StoryAgentGenerationNotice, props));
        expect(html).toContain("取消生成");

        const tree = StoryAgentGenerationNotice(props);
        const cancelButton = findButtons(tree).find((button) => button.props.children === "取消生成");
        expect(cancelButton).toBeDefined();
        cancelButton?.props.onClick?.();
        expect(onCancel).toHaveBeenCalledTimes(1);

        const cancellingHtml = renderToStaticMarkup(createElement(StoryAgentGenerationNotice, {
            ...props,
            cancelling: true,
        }));
        expect(cancellingHtml).toContain("正在取消…");
        expect(cancellingHtml).toContain("disabled");
    });

    it.each(["completed", "cancelled", "failed"] as const)("does not render cancel button in %s state", (status) => {
        const generation = storyAgentGenerationSchema.parse({
            runId: "run-agent-1",
            storyId: "story-a",
            task: "story.summarize",
            status,
            candidateId: null,
            errorCode: status === "failed" ? "timeout" : null,
        });
        const html = renderToStaticMarkup(createElement(StoryAgentGenerationNotice, {
            generation,
            canRecover: false,
            recovering: false,
            onRecover: vi.fn(),
            canCancel: true,
            cancelling: false,
            onCancel: vi.fn(),
        }));
        expect(html).not.toContain("取消生成");
    });

    it("executeStoryAgentCancel calls cancelStoryAgentGeneration, clears storage, handles 409 and failures", async () => {
        const cancelledGeneration = storyAgentGenerationSchema.parse({
            runId: "run-agent-1",
            storyId: "story-a",
            task: "story.summarize",
            status: "cancelled",
            candidateId: null,
            errorCode: null,
        });
        const api: GenerationClient = {
            proposeStoryAgentCandidate: vi.fn(),
            storyAgentGeneration: vi.fn(async () => cancelledGeneration),
            cancelStoryAgentGeneration: vi.fn(async () => cancelledGeneration),
        };
        const clearStorage = vi.fn(() => true);
        const onResult = vi.fn();
        const onSettled = vi.fn();
        const onError = vi.fn();

        await executeStoryAgentCancel({
            storyId: "story-a",
            runId: "run-agent-1",
            api,
            clearStorage,
            onResult,
            onSettled,
            onError,
        });
        expect(api.cancelStoryAgentGeneration).toHaveBeenCalledWith("story-a", "run-agent-1");
        expect(clearStorage).toHaveBeenCalledTimes(1);
        expect(onResult).toHaveBeenCalledWith(cancelledGeneration);
        expect(onError).toHaveBeenCalledWith(null);
        expect(onSettled).toHaveBeenCalledTimes(1);

        const completedGeneration = storyAgentGenerationSchema.parse({
            runId: "run-agent-1",
            storyId: "story-a",
            task: "story.summarize",
            status: "completed",
            candidateId: "cand-1",
            errorCode: null,
        });
        const conflictApi: Pick<GenerationClient, "cancelStoryAgentGeneration" | "storyAgentGeneration"> = {
            cancelStoryAgentGeneration: vi.fn(async () => {
                throw new CosmosTransportError(409, { code: "conflict", message: "already settled" });
            }),
            storyAgentGeneration: vi.fn(async () => completedGeneration),
        };
        const conflictClear = vi.fn(() => true);
        const conflictSettled = vi.fn();
        const conflictResult = vi.fn();
        await executeStoryAgentCancel({
            storyId: "story-a",
            runId: "run-agent-1",
            api: conflictApi,
            clearStorage: conflictClear,
            onResult: conflictResult,
            onSettled: conflictSettled,
            onError: vi.fn(),
        });
        expect(conflictApi.storyAgentGeneration).toHaveBeenCalledWith("story-a", "run-agent-1");
        expect(conflictResult).toHaveBeenCalledWith(completedGeneration);
        expect(conflictClear).toHaveBeenCalledTimes(1);
        expect(conflictSettled).toHaveBeenCalledTimes(1);

        const failingError = vi.fn();
        await executeStoryAgentCancel({
            storyId: "story-a",
            runId: "run-agent-1",
            api: {
                cancelStoryAgentGeneration: vi.fn(async () => { throw new Error("network down"); }),
                storyAgentGeneration: vi.fn(),
            },
            clearStorage: vi.fn(() => true),
            onResult: vi.fn(),
            onSettled: vi.fn(),
            onError: failingError,
        });
        expect(failingError).toHaveBeenCalledWith("取消建议生成失败，请稍后重试。");
    });
});
