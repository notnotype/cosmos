import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CosmosTransportError, type ArtifactSnapshot, type DeepReadGeneration } from "@cosmos/api-views";
import { Dialog } from "@/shared/ui/dialog";
import { createDeepReadFixtureApi, deepReadRevisionFixture } from "@/lab/deep-read-fixtures";
import { deepReadHttpError, executeDeepReadCancel, type DeepReadClient, type DeepReadViewState } from "@/features/story/viewmodel/use-deep-read";
import { DeepReadReport, DeepReadSection } from "@/features/story/view/deep-read-panel";

function renderReport(old = false) {
    return renderToStaticMarkup(createElement(Dialog, {}, createElement(DeepReadReport, {
        revision: deepReadRevisionFixture(), old, onEvidence: vi.fn(),
    })));
}
afterEach(() => vi.unstubAllGlobals());

describe("deep read report", () => {
    it("renders immutable provenance, source status, opinion, cost and evidence actions", () => {
        const html = renderReport(true);
        for (const text of ["旧版本", "只读", "来源已更新", "Agent 观点", "lab-provider / lab-model", "实际成本", "0.3 USD", "来源证据 1"]) expect(html).toContain(text);
        expect(html).toContain('data-content-block="paragraph"');
        expect(html).toContain('data-content-block="code"');
        expect(html).not.toContain("<img");
        expect(html).not.toContain("<iframe");
    });
    it("renders current without changing or editing the report", () => {
        const html = renderReport();
        expect(html).toContain("当前版本");
        expect(html).not.toContain("<textarea");
        expect(html).not.toContain("contenteditable");
    });
    it.each([400, 404, 409, 503, 500])("uses fixed safe copy for HTTP %s", (status) => {
        const copy = deepReadHttpError(new CosmosTransportError(status, { message: "PRIVATE_PROVIDER_DETAIL" }));
        expect(copy).not.toContain("PRIVATE_PROVIDER_DETAIL");
        expect(copy.length).toBeGreaterThan(5);
        if (status === 409) expect(copy).toBe("该 Story 已有进行中的深入阅读");
    });
    it("fixture replays keys, preserves terminal revisions and uses precise evidence reads", async () => {
        const store = new Map<string, string>();
        vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
        const count = vi.fn();
        const api = createDeepReadFixtureApi("idle", "story", { hold: false, loseResponse: false }, count);
        const queued = await api.createStoryDeepRead("story", {}, "same-key");
        expect(await api.createStoryDeepRead("story", {}, "same-key")).toEqual(queued);
        const completed = await api.storyDeepReadGeneration("story", queued.runId);
        expect(completed).toMatchObject({ status: "completed", publishedRevision: 1 });
        expect(await api.storyDeepReadGeneration("story", queued.runId)).toEqual(completed);
        const artifact = (await api.storyDeepReadArtifact("story")).artifact;
        expect(artifact?.revisions).toHaveLength(1);
        expect(artifact?.current?.revision).toBe(1);
        expect((await api.revisionContent("lab-revision", 2)).representation?.representationVersion).toBe(2);
        await expect(api.revisionContent("lab-revision", 1)).rejects.toThrow("Imprecise evidence read");
    });
    it("fixture supports cancelling an active deep read generation", async () => {
        const store = new Map<string, string>();
        vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value) });
        const api = createDeepReadFixtureApi("idle", "story", { hold: true, loseResponse: false }, vi.fn());
        const queued = await api.createStoryDeepRead("story", {}, "cancel-key");
        const cancelled = await api.cancelStoryDeepReadGeneration("story", queued.runId);
        expect(cancelled).toMatchObject({ runId: queued.runId, storyId: "story", status: "cancelled" });
    });
});

function findButtons(node: ReactNode): ReactElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>[] {
    if (Array.isArray(node)) return node.flatMap(findButtons);
    if (!isValidElement(node)) return [];
    const props = node.props as { children?: ReactNode; onClick?: () => void; disabled?: boolean };
    const matches = typeof props.onClick === "function" ? [node as ReactElement<{ children?: ReactNode; onClick?: () => void; disabled?: boolean }>] : [];
    return [...matches, ...findButtons(props.children)];
}

function mockViewState(overrides: Partial<DeepReadViewState> = {}): DeepReadViewState {
    return {
        artifact: null,
        generation: null,
        ready: true,
        sending: false,
        cancelling: false,
        active: false,
        canCancel: false,
        start: vi.fn(),
        recover: vi.fn(async () => {}),
        cancel: vi.fn(async () => {}),
        error: null,
        unknownRequest: false,
        storageError: false,
        ...overrides,
    };
}

const runningGeneration: DeepReadGeneration = {
    runId: "run-deep-1",
    storyId: "story-1",
    status: "running",
    modelId: "model-1",
    provider: null,
    model: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    publishedRevision: null,
    errorCode: null,
};

describe("deep read cancel and pin controls", () => {
    it("renders cancel button in running state and triggers cancel action", async () => {
        const api = createDeepReadFixtureApi("idle", "story-1", { hold: true, loseResponse: false }, vi.fn());
        const cancel = vi.fn(async () => {});
        const state = mockViewState({ generation: runningGeneration, active: true, canCancel: true, cancel });
        const html = renderToStaticMarkup(createElement(DeepReadSection, { storyId: "story-1", api, state }));

        expect(html).toContain('id="story-deep-read"');
        expect(html).toContain("正在生成深入阅读，已有报告仍可阅读");
        expect(html).toContain("取消生成");

        const tree = DeepReadSection({ storyId: "story-1", api, state });
        const cancelButton = findButtons(tree).find((button) => button.props.children === "取消生成");
        expect(cancelButton).toBeDefined();
        cancelButton?.props.onClick?.();
        expect(cancel).toHaveBeenCalledTimes(1);

        const cancellingHtml = renderToStaticMarkup(createElement(DeepReadSection, {
            storyId: "story-1",
            api,
            state: mockViewState({ generation: runningGeneration, active: true, canCancel: true, cancelling: true }),
        }));
        expect(cancellingHtml).toContain("正在取消…");
        expect(cancellingHtml).toContain("disabled");
    });

    it("renders pin button when artifact.current exists and triggers onPinArtifact", () => {
        const api = createDeepReadFixtureApi("idle", "story-1", { hold: false, loseResponse: false }, vi.fn());
        const current = deepReadRevisionFixture();
        const { sections, input, ...summary } = current;
        void sections;
        void input;
        const artifact: ArtifactSnapshot = {
            id: "artifact-deep-1",
            storyId: "story-1",
            kind: "story-deep-read",
            generation: null,
            current,
            revisions: [summary],
        };
        const onPinArtifact = vi.fn();
        const state = mockViewState({ artifact });
        const html = renderToStaticMarkup(createElement(DeepReadSection, { storyId: "story-1", api, state, onPinArtifact }));
        expect(html).toContain("固定报告到看板");

        const tree = DeepReadSection({ storyId: "story-1", api, state, onPinArtifact });
        const pinButton = findButtons(tree).find((button) => button.props.children === "固定报告到看板");
        expect(pinButton).toBeDefined();
        pinButton?.props.onClick?.();
        expect(onPinArtifact).toHaveBeenCalledWith("artifact-deep-1");

        const withoutCurrentHtml = renderToStaticMarkup(createElement(DeepReadSection, {
            storyId: "story-1",
            api,
            state: mockViewState({ artifact: { ...artifact, current: null } }),
            onPinArtifact,
        }));
        expect(withoutCurrentHtml).not.toContain("固定报告到看板");
    });

    it("executeDeepReadCancel calls API, clears storage, syncs 409 and maps errors safely", async () => {
        const cancelledResult: DeepReadGeneration = { ...runningGeneration, status: "cancelled" };
        const cancelApi: Pick<DeepReadClient, "cancelStoryDeepReadGeneration"> = {
            cancelStoryDeepReadGeneration: vi.fn(async () => cancelledResult),
        };
        const persist = vi.fn(() => true);
        const refresh = vi.fn(async () => null);
        const onResult = vi.fn();
        const onError = vi.fn();

        await executeDeepReadCancel({
            storyId: "story-1",
            runId: "run-deep-1",
            api: cancelApi,
            persist,
            refresh,
            onResult,
            onError,
        });
        expect(cancelApi.cancelStoryDeepReadGeneration).toHaveBeenCalledWith("story-1", "run-deep-1");
        expect(persist).toHaveBeenCalledWith(null);
        expect(onResult).toHaveBeenCalledWith(cancelledResult);
        expect(onError).toHaveBeenCalledWith(null);
        expect(refresh).toHaveBeenCalledTimes(1);

        const conflictApi: Pick<DeepReadClient, "cancelStoryDeepReadGeneration"> = {
            cancelStoryDeepReadGeneration: vi.fn(async () => {
                throw new CosmosTransportError(409, { code: "conflict", message: "already finished" });
            }),
        };
        const conflictPersist = vi.fn(() => true);
        const conflictRefresh = vi.fn(async () => null);
        const conflictResult = vi.fn();
        const conflictError = vi.fn();
        await executeDeepReadCancel({
            storyId: "story-1",
            runId: "run-deep-1",
            api: conflictApi,
            persist: conflictPersist,
            refresh: conflictRefresh,
            onResult: conflictResult,
            onError: conflictError,
        });
        expect(conflictPersist).toHaveBeenCalledWith(null);
        expect(conflictRefresh).toHaveBeenCalledTimes(1);
        expect(conflictResult).toHaveBeenCalledWith(null);
        expect(conflictError).toHaveBeenCalledWith(null);

        const failingApi: Pick<DeepReadClient, "cancelStoryDeepReadGeneration"> = {
            cancelStoryDeepReadGeneration: vi.fn(async () => { throw new Error("network down"); }),
        };
        const failedError = vi.fn();
        await executeDeepReadCancel({
            storyId: "story-1",
            runId: "run-deep-1",
            api: failingApi,
            persist: vi.fn(() => true),
            refresh: vi.fn(async () => null),
            onResult: vi.fn(),
            onError: failedError,
        });
        expect(failedError).toHaveBeenCalledWith("取消深入阅读失败，请稍后重试。");
    });
});
