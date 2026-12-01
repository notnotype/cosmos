import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    ContentQuery,
    EntryNotFoundError,
    EntryStoryLinkConflictError,
    StoryAgentCandidateError,
    StoryAgentCandidates,
    StoryAgentWorkflowControl,
    StoryMergeConflictError,
    StoryNotFoundError,
    StoryRevisionConflictError,
    StorySplitConflictError,
    StorySubtypeInvalidError,
    StoryUserStateMigrationConflictError,
    WorkflowHostConflictError,
    WorkflowHostError,
    type WorkflowEnvelope,
} from "@cosmos/backend";
import type { ConfiguredModelSnapshot } from "@cosmos/api-views";
import { StoryController } from "../../../src/modules/story/index.js";
import type { CreateWorkflowEnvelopeInput } from "../../../src/modules/workflow/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const configuredModel: ConfiguredModelSnapshot = {
    id: "model-1", providerId: "provider-1", modelId: "upstream-model", name: "Model", contextWindow: 4096,
    maxOutputTokens: 1024, version: 1, inputPricePerMillion: 1, outputPricePerMillion: 1,
    currency: "USD", tieredPricingEnabled: false, tieredPricingThreshold: null,
    highInputPricePerMillion: null, highOutputPricePerMillion: null,
    highCacheWritePricePerMillion: null, highCacheReadPricePerMillion: null,
    createdAt: "2026-10-08T12:00:00.000Z", updatedAt: "2026-10-08T12:00:00.000Z",
};

function workflowEnvelope(input: CreateWorkflowEnvelopeInput): WorkflowEnvelope {
    return {
        ...input, idempotencyKey: input.idempotencyKey ?? null, status: "queued", resumeRequired: false,
        createdAt: "2026-10-08T12:00:00.000Z", updatedAt: "2026-10-08T12:00:00.000Z", startedAt: null, finishedAt: null,
    };
}

function entryDetailFixture(entryId: string) {
    return {
        id: entryId, sourceId: "source-a", sourceName: "Source A", sourceKind: "rss",
        currentRevisionId: "er-a-1", metrics: null,
        revisions: [{
            id: "er-a-1", revision: 1, title: "Entry A", summary: null, contentText: "body", webUrl: null,
            contentKind: "article", publisher: null, publishedAt: null, updatedAt: null, sourcePublishedAt: null,
            createdAt: "2026-08-08T00:00:00.000Z", assets: [],
        }],
        observations: [],
    };
}

function storyDetailFixture() {
    return {
        story: { id: "story-a", kind: "document", subtype: null, revisionId: "rev-a-1", title: "Story A", summary: null },
        entry: entryDetailFixture("entry-a"),
        entries: [entryDetailFixture("entry-a")],
    };
}

function makeController(
    storyPort: Record<string, unknown>,
    opts: { candidates?: StoryAgentCandidates; control?: StoryAgentWorkflowControl } = {},
) {
    return withPipes(new StoryController(storyPort as never, opts.candidates, opts.control));
}

describe("StoryController orchestration & entry-story evidence", () => {
    it("moves entries, updates revisions with timeRange/keyFacts, splits and migrates user state", async () => {
        const movePort = { moveEntryToStory: vi.fn().mockResolvedValue(storyDetailFixture()) };
        await expect(makeController(movePort).moveEntryToStory("story-a", { entryId: "entry-b", actor: "user" } as never))
            .resolves.toMatchObject({ story: { id: "story-a" } });
        expect(movePort.moveEntryToStory).toHaveBeenCalledWith({ entryId: "entry-b", storyId: "story-a", actor: "user", reason: null });

        const timeRange = {
            start: { exact: "2026-09-14T09:30:00.000Z", exactPrecision: "second", fallback: null },
            end: { exact: null, exactPrecision: null, fallback: { raw: "2026 年", lowerBound: "2026-01-01T00:00:00.000Z", precision: "year", timezone: null, confidence: "uncertain" } },
        };
        const keyFacts = [{ text: "上下文窗口 1M", entryId: "entry-a" }, { text: "第三方测评", entryId: null }];
        const revPort = { updateStoryRevision: vi.fn().mockResolvedValue(storyDetailFixture()) };
        await makeController(revPort).updateStoryRevision("story-a", { baseRevisionId: "rev-a-1", title: "Story A", kind: "event", timeRange, keyFacts } as never);
        expect(revPort.updateStoryRevision).toHaveBeenCalledWith(expect.objectContaining({ timeRange, keyFacts }));

        const clearing = { updateStoryRevision: vi.fn().mockResolvedValue(storyDetailFixture()) };
        await makeController(clearing).updateStoryRevision("story-a", { baseRevisionId: "rev-a-1", title: "Story A", kind: "event" } as never);
        expect(clearing.updateStoryRevision).toHaveBeenCalledWith(expect.objectContaining({ timeRange: null, keyFacts: [] }));

        const splitPort = {
            splitStory: vi.fn().mockResolvedValue({ ...storyDetailFixture(), story: { ...storyDetailFixture().story, status: "split", replacedBy: [] }, entry: null, entries: [] }),
        };
        await expect(makeController(splitPort).splitStory("story-a", {
            successors: [{ title: "Event A", kind: "event", entryIds: ["entry-a"] }, { title: "Event B", kind: "event", entryIds: ["entry-b"], entityIds: ["entity-a"] }],
            actor: "user", reason: "错误合并",
        } as never)).resolves.toMatchObject({ story: { status: "split" }, entry: null });
        await expect(makeController({ splitStory: vi.fn() }).splitStory("story-a", { successors: [{ title: "A", kind: "event", entryIds: ["entry-a"] }] } as never))
            .rejects.toBeInstanceOf(BadRequestException);

        const migResult = { sourceStoryId: "story-shell", targetStoryId: "story-a", favorite: { moved: 1, deduped: 0 }, labelAssignments: { moved: 1, deduped: 1 }, collectionItems: { moved: 0, deduped: 0 }, annotations: { moved: 2, deduped: 0 }, spotlightPlacements: { moved: 0, deduped: 0 } };
        const migPort = { migrateStoryUserState: vi.fn().mockResolvedValue(migResult) };
        await expect(makeController(migPort).migrateStoryUserState("story-shell", {
            targetStoryId: "story-a", favorite: true, labelIds: ["label-a", "label-b"], annotationIds: ["annotation-a", "annotation-b"],
            actor: "user", reason: "归到主事件", basis: "entry-a 才是主事件",
        } as never)).resolves.toEqual(migResult);
        expect(migPort.migrateStoryUserState).toHaveBeenCalledWith(expect.objectContaining({ collectionIds: [], spotlightPlacementIds: [] }));
    });

    it("maps Story/Subtype/Entry-Story 404, 409 and 400 validation_failed contracts", async () => {
        await expect(makeController({ moveEntryToStory: vi.fn().mockRejectedValue(new StoryNotFoundError("m")) })
            .moveEntryToStory("m", { entryId: "entry-b" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ updateStoryRevision: vi.fn().mockRejectedValue(new StoryRevisionConflictError("story-a")) })
            .updateStoryRevision("story-a", { baseRevisionId: "rev-a-1", title: "Stale", summary: null, kind: "event", subtype: null } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ splitStory: vi.fn().mockRejectedValue(new StorySplitConflictError("split")) })
            .splitStory("story-a", { successors: [{ title: "A", kind: "event", entryIds: ["e1"] }, { title: "B", kind: "event", entryIds: ["e2"] }] } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ migrateStoryUserState: vi.fn().mockRejectedValue(new StoryUserStateMigrationConflictError("c")) })
            .migrateStoryUserState("story-shell", { targetStoryId: "story-other" } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ mergeStories: vi.fn().mockRejectedValue(new StoryMergeConflictError("m")) })
            .mergeStories({ canonicalStoryId: "story-a", obsoleteStoryIds: ["story-c"] } as never)).rejects.toBeInstanceOf(ConflictException);

        const subCtrl = makeController({
            listStorySubtypes: vi.fn().mockResolvedValue([{ id: "media.comic", kind: "media", version: 1, label: "漫画", description: null, status: "active", identityPolicy: "same-work-v1", owner: "core" }]),
            updateStoryRevision: vi.fn().mockRejectedValue(new StorySubtypeInvalidError("Unknown Story subtype: media.unknown")),
            splitStory: vi.fn().mockRejectedValue(new StorySubtypeInvalidError("Unknown Story subtype: media.unknown")),
        });
        const page = await subCtrl.listStorySubtypes({ kind: "media" } as never);
        expect(page.items).toHaveLength(1);
        await expect(subCtrl.listStorySubtypes({ kind: "unknown" } as never)).rejects.toBeInstanceOf(BadRequestException);

        const revErr = await subCtrl.updateStoryRevision("story-a", { baseRevisionId: "rev-a-1", title: "A", kind: "media", subtype: "media.unknown" } as never).catch((v) => v);
        expect(revErr).toBeInstanceOf(BadRequestException);
        expect(revErr.getResponse()).toMatchObject({ code: "validation_failed" });

        const linkPort = {
            linkEntryStory: vi.fn().mockResolvedValue({ story: { id: "story-b" }, evidence: [] }),
            unlinkEntryStory: vi.fn().mockResolvedValue({ story: { id: "story-b" }, evidence: [] }),
        };
        await expect(makeController(linkPort).linkEntryStory({ entryId: "entry-a", storyId: "story-b", relationType: "evidence_for", evidence: "官方公告" } as never))
            .resolves.toMatchObject({ story: { id: "story-b" } });
        await expect(makeController(linkPort).unlinkEntryStory({ entryId: "entry-a", storyId: "story-b" } as never))
            .resolves.toMatchObject({ story: { id: "story-b" } });
        await expect(makeController({ linkEntryStory: vi.fn().mockRejectedValue(new EntryStoryLinkConflictError("entry-a", "story-a")) })
            .linkEntryStory({ entryId: "entry-a", storyId: "story-a", relationType: "evidence_for" } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ linkEntryStory: vi.fn().mockRejectedValue(new EntryNotFoundError("m")) })
            .linkEntryStory({ entryId: "m", storyId: "story-b", relationType: "evidence_for" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({}).linkEntryStory({ entryId: "entry-a", storyId: "story-b", relationType: "supports" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });
});

describe("StoryController Story Agent generation & candidates", () => {
    it.each([
        { label: "no default", defaultModelId: null, selection: null },
        { label: "stale default", defaultModelId: "missing-model", selection: null },
        { label: "inactive provider", defaultModelId: "inactive-model", selection: { model: configuredModel, providerState: "paused" } },
    ])("rejects enqueue with $label before creating a workflow", async ({ defaultModelId, selection }) => {
        const createWorkflowEnvelope = vi.fn(async (input: CreateWorkflowEnvelopeInput) => workflowEnvelope(input));
        const control = new StoryAgentWorkflowControl({
            store: {
                findWorkflowEnvelopeByIdempotencyKey: vi.fn(async () => null),
                createWorkflowEnvelope,
                loadWorkflowEnvelope: async () => null,
                cancelWorkflowRun: vi.fn(),
            },
            stories: { readStory: vi.fn(async () => ({ storyId: "story-1", storyRevisionId: "revision-1", title: "Story", summary: "", entryRevisionIds: [] })) },
            content: new ContentQuery({ readContentSource: async () => null }),
            systemConfig: {
                getDefaultModelId: vi.fn(async () => defaultModelId),
                getStoryAgentTimeoutSeconds: vi.fn(async () => 300),
                getModelSelection: vi.fn(async () => selection),
            },
        });
        await expect(makeController({}, { control }).proposeStoryAgentCandidate("story-1", { task: "story.summarize" } as never, "key"))
            .rejects.toMatchObject({ status: 409, response: { code: "conflict", message: "请先在设置页选择一个可用的默认模型。" } });
        expect(createWorkflowEnvelope).not.toHaveBeenCalled();
    });

    it("pins the resolved default model into the frozen snapshot while preserving same-key replay after default model changes", async () => {
        let saved: WorkflowEnvelope | null = null;
        const createWorkflowEnvelope = vi.fn(async (input: CreateWorkflowEnvelopeInput) => {
            saved = workflowEnvelope(input);
            return saved;
        });
        const getDefaultModelId = vi.fn(async () => "model-1");
        const getModelSelection = vi.fn(async (modelId: string) => modelId === "model-1" ? { model: configuredModel, providerState: "active" } : null);
        const control = new StoryAgentWorkflowControl({
            store: {
                findWorkflowEnvelopeByIdempotencyKey: vi.fn(async () => saved),
                createWorkflowEnvelope,
                loadWorkflowEnvelope: async () => null,
                cancelWorkflowRun: vi.fn(),
            },
            stories: { readStory: vi.fn(async () => ({ storyId: "story-1", storyRevisionId: "revision-1", title: "Story", summary: "", entryRevisionIds: [] })) },
            content: new ContentQuery({ readContentSource: async () => null }),
            systemConfig: { getDefaultModelId, getModelSelection, getStoryAgentTimeoutSeconds: async () => 300 },
        });
        const ctrl = makeController({}, { control });

        const queued = await ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize" } as never, "default-pin-key");
        expect(saved).not.toBeNull();
        const snapshot = saved!.inputSnapshot as { request: Record<string, unknown>; prepared: { input: { modelId?: string } } };
        expect(snapshot.request.modelId).toBeUndefined();
        expect(snapshot.prepared.input.modelId).toBe("model-1");
        expect(createWorkflowEnvelope).toHaveBeenCalledTimes(1);

        getDefaultModelId.mockResolvedValue("model-2");
        getModelSelection.mockResolvedValue(null);
        await expect(ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize" } as never, "default-pin-key")).resolves.toEqual(queued);
        expect(createWorkflowEnvelope).toHaveBeenCalledTimes(1);
    });

    it("enqueues with explicit model, replays idempotently, rejects unknown fields and manages candidates", async () => {
        let saved: WorkflowEnvelope | null = null;
        const getModelSelection = vi.fn(async (modelId: string) => modelId === "explicit-model" ? { model: configuredModel, providerState: "active" } : null);
        const control = new StoryAgentWorkflowControl({
            store: {
                findWorkflowEnvelopeByIdempotencyKey: vi.fn(async () => saved),
                createWorkflowEnvelope: vi.fn(async (input: CreateWorkflowEnvelopeInput) => { saved = workflowEnvelope(input); return saved; }),
                loadWorkflowEnvelope: async () => null,
                cancelWorkflowRun: vi.fn(),
            },
            stories: { readStory: vi.fn(async () => ({ storyId: "story-1", storyRevisionId: "revision-1", title: "Story", summary: "", entryRevisionIds: [] })) },
            content: new ContentQuery({ readContentSource: async () => null }),
            systemConfig: { getDefaultModelId: vi.fn(async () => "missing-default"), getModelSelection, getStoryAgentTimeoutSeconds: async () => 300 },
        });
        const ctrl = makeController({}, { control });
        const queued = await ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize", modelId: "explicit-model" } as never, "key");
        getModelSelection.mockResolvedValueOnce(null);
        await expect(ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize", modelId: "explicit-model" } as never, "key")).resolves.toEqual(queued);
        await expect(ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize", provider: "attacker" } as never, "key")).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.proposeStoryAgentCandidate("story-1", { task: "story.summarize" } as never, "")).rejects.toBeInstanceOf(BadRequestException);
        expect(Reflect.getMetadata("__httpCode__", StoryController.prototype.proposeStoryAgentCandidate)).toBe(202);

        const readSpy = vi.spyOn(control, "read").mockRejectedValueOnce(new WorkflowHostError("not_found", "Not found"));
        await expect(ctrl.storyAgentGeneration("story-1", "missing")).rejects.toBeInstanceOf(NotFoundException);
        expect(readSpy).toHaveBeenCalledWith("story-1", "missing");

        const decide = vi.fn(async () => { throw new StoryAgentCandidateError("conflict", "conflict"); });
        const candidates = new StoryAgentCandidates({
            list: vi.fn(async () => []),
            listGlobal: vi.fn(async () => []),
            decide,
            save: async () => { throw new Error("unused"); },
        });
        const candCtrl = makeController({}, { candidates });
        await expect(candCtrl.listStoryAgentCandidates("story-1")).resolves.toEqual([]);
        await expect(candCtrl.decideStoryAgentCandidate("c1", { decision: "accept", actorId: "agent" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(candCtrl.decideStoryAgentCandidate("c1", { decision: "reject" } as never)).rejects.toMatchObject({ status: 409 });
        decide.mockRejectedValueOnce(new StoryAgentCandidateError("not_found", "not found"));
        await expect(candCtrl.decideStoryAgentCandidate("missing", { decision: "accept" } as never)).rejects.toBeInstanceOf(NotFoundException);
    });
    it("cancels Story Agent generation and handles 200/400/404/409 responses", async () => {
        expect(Reflect.getMetadata("__httpCode__", StoryController.prototype.cancelStoryAgentGeneration)).toBe(200);

        const snapshot = {
            request: { task: "story.summarize" },
            prepared: {
                story: { storyId: "story-1", storyRevisionId: "rev-1", title: "Story", summary: "", entryRevisionIds: [] },
                task: "story.summarize",
                views: [],
                input: {
                    modelId: "model-1",
                    messages: [{ role: "user", content: "p" }],
                    tools: [],
                    budget: { maxDurationMs: 1000, maxToolCalls: 0, maxOutputTokens: 256 },
                    metadata: {},
                },
            },
            candidateId: "story-candidate-run-1",
            createdAt: "2026-10-08T12:00:00.000Z",
        };
        let stored: WorkflowEnvelope | null = workflowEnvelope({
            runId: "run-1",
            idempotencyKey: "k1",
            definition: { key: "cosmos.story-agent", version: "1", manifestHash: "h" },
            inputSnapshot: snapshot,
            productRun: { storyId: "story-1", status: "queued" },
        });
        const cancelWorkflowRun = vi.fn(async ({ runId }: { runId: string }) => {
            stored = { ...stored!, runId, status: "cancelled", finishedAt: "2026-10-08T12:01:00.000Z" };
            return stored;
        });
        const control = new StoryAgentWorkflowControl({
            store: {
                findWorkflowEnvelopeByIdempotencyKey: vi.fn(async () => null),
                createWorkflowEnvelope: vi.fn(),
                loadWorkflowEnvelope: vi.fn(async (runId: string) => (stored?.runId === runId ? stored : null)),
                cancelWorkflowRun,
            },
            stories: { readStory: vi.fn() },
            content: new ContentQuery({ readContentSource: async () => null }),
            systemConfig: { getDefaultModelId: vi.fn(), getModelSelection: vi.fn(), getStoryAgentTimeoutSeconds: vi.fn() },
        });
        const ctrl = makeController({}, { control });

        await expect(ctrl.cancelStoryAgentGeneration("story-1", "run-1")).resolves.toEqual({
            runId: "run-1", storyId: "story-1", task: "story.summarize", status: "cancelled", candidateId: null, errorCode: null,
        });
        expect(cancelWorkflowRun).toHaveBeenCalledWith({ runId: "run-1", reason: "用户取消" });

        // Idempotent when already cancelled
        await expect(ctrl.cancelStoryAgentGeneration("story-1", "run-1")).resolves.toMatchObject({ status: "cancelled" });
        expect(cancelWorkflowRun).toHaveBeenCalledTimes(1);

        // 400 when blank storyId or runId
        await expect(ctrl.cancelStoryAgentGeneration("   ", "run-1")).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.cancelStoryAgentGeneration("story-1", " ")).rejects.toBeInstanceOf(BadRequestException);

        // 404 when missing or mismatched storyId
        await expect(ctrl.cancelStoryAgentGeneration("story-1", "missing-run")).rejects.toBeInstanceOf(NotFoundException);
        await expect(ctrl.cancelStoryAgentGeneration("other-story", "run-1")).rejects.toBeInstanceOf(NotFoundException);

        // 409 when completed, failed, or conflict thrown by store
        stored = { ...stored!, status: "completed" };
        await expect(ctrl.cancelStoryAgentGeneration("story-1", "run-1")).rejects.toBeInstanceOf(ConflictException);
        stored = { ...stored!, status: "failed" };
        await expect(ctrl.cancelStoryAgentGeneration("story-1", "run-1")).rejects.toBeInstanceOf(ConflictException);
        stored = { ...stored!, status: "running" };
        cancelWorkflowRun.mockRejectedValueOnce(new WorkflowHostConflictError("Already finished."));
        await expect(ctrl.cancelStoryAgentGeneration("story-1", "run-1")).rejects.toBeInstanceOf(ConflictException);

        // 409 when control not configured
        await expect(makeController({}).cancelStoryAgentGeneration("story-1", "run-1")).rejects.toBeInstanceOf(ConflictException);
    });

    it("lists global Story Agent candidates with filters and validates query parameters", async () => {
        const item = {
            candidate: {
                id: "cand-1",
                storyId: "story-1",
                storyRevisionId: "rev-1",
                producer: "agent" as const,
                producerVersion: "story-agent@1",
                provider: "fake",
                model: "fixture",
                inputSources: [],
                confidence: null,
                proposal: { task: "story.summarize" as const, title: "Title", summary: "Summary", keyFacts: [] },
                createdAt: "2026-10-08T12:00:00.000Z",
            },
            status: "pending" as const,
            sourceStatus: "current" as const,
            storyTitle: "Story Title",
        };
        const listGlobal = vi.fn(async () => [item]);
        const candidates = new StoryAgentCandidates({
            list: vi.fn(async () => []),
            listGlobal,
            decide: vi.fn(),
            save: async () => { throw new Error("unused"); },
        });
        const ctrl = makeController({}, { candidates });

        await expect(ctrl.listGlobalStoryAgentCandidates(undefined as never)).resolves.toEqual({ items: [item] });
        expect(listGlobal).toHaveBeenCalledWith({ status: undefined, limit: 50 });

        await expect(ctrl.listGlobalStoryAgentCandidates({ status: "pending", limit: "25" } as never)).resolves.toEqual({ items: [item] });
        expect(listGlobal).toHaveBeenCalledWith({ status: "pending", limit: 25 });

        await expect(ctrl.listGlobalStoryAgentCandidates({ status: "unknown" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.listGlobalStoryAgentCandidates({ limit: "0" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.listGlobalStoryAgentCandidates({ limit: "101" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.listGlobalStoryAgentCandidates({ limit: "1.5" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(ctrl.listGlobalStoryAgentCandidates({ limit: "abc" } as never)).rejects.toBeInstanceOf(BadRequestException);

        await expect(makeController({}).listGlobalStoryAgentCandidates({} as never)).rejects.toBeInstanceOf(ConflictException);
    });
});
