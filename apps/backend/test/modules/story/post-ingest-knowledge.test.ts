import { describe, expect, it, vi } from "vitest";
import { noopLogger, type LoggerPort } from "@cosmos/plugin-sdk";
import type { PostIngestKnowledgeCandidate, SourceKnowledgePolicy, StoryAgentGeneration } from "@cosmos/api-views";
import {
    PostIngestKnowledgeService,
    type AutoKnowledgeStoryMeta,
    type PostIngestKnowledgeDeps,
} from "../../../src/modules/story/application/post-ingest-knowledge.js";
import {
    WorkflowHostConflictError,
    type HostActionExecutionFence,
} from "../../../src/modules/workflow/index.js";

function makePolicy(overrides: Partial<SourceKnowledgePolicy> = {}): SourceKnowledgePolicy {
    return {
        enabled: true,
        task: "story.summarize",
        maxStoriesPerRun: 3,
        includeRevised: false,
        ...overrides,
    };
}

function makeCandidate(
    storyId: string,
    triggerReason: "created" | "revised" = "created",
    idx = 1,
): PostIngestKnowledgeCandidate {
    return {
        storyId,
        entryId: `entry-${storyId}-${idx}`,
        entryRevisionId: `er-${storyId}-${idx}`,
        triggerReason,
    };
}

function makeHarness(overrides: Partial<PostIngestKnowledgeDeps> = {}) {
    let runCounter = 0;
    const enqueue = vi.fn<PostIngestKnowledgeDeps["storyAgentControl"]["enqueue"]>(async (input) => {
        runCounter += 1;
        return {
            runId: `run-agent-${runCounter}`,
            storyId: input.storyId,
            task: input.task,
            status: "queued",
            candidateId: null,
            errorCode: null,
        } satisfies StoryAgentGeneration;
    });
    const getDefaultModelId = vi.fn<PostIngestKnowledgeDeps["systemConfig"]["getDefaultModelId"]>(async () => "model-1");
    const getModelSelection = vi.fn<PostIngestKnowledgeDeps["systemConfig"]["getModelSelection"]>(async () => ({
        providerState: "active",
    }));
    const readForAutoKnowledge = vi.fn<PostIngestKnowledgeDeps["stories"]["readForAutoKnowledge"]>(
        async (storyId): Promise<AutoKnowledgeStoryMeta | null> => ({
            storyId,
            storyRevisionId: `srev-${storyId}`,
            isHistoricalShell: false,
            entryRevisionIds: [`er-${storyId}-1`],
        }),
    );
    const structuredContent = vi.fn<PostIngestKnowledgeDeps["content"]["structuredContent"]>(async (target) => ({
        entryId: `entry-${target.entryRevisionId}`,
        entryRevisionId: target.entryRevisionId,
        representation: {
            id: `rep-${target.entryRevisionId}`,
            entryRevisionId: target.entryRevisionId,
            representationVersion: 1,
            parserVersion: "p@1",
            status: "complete",
            blocks: [],
            contentText: "Content",
            qualitySignals: {
                characterCount: 7,
                blockCount: 0,
                paragraphCount: 0,
                headingCount: 0,
                listItemCount: 0,
                codeBlockCount: 0,
                quoteCount: 0,
                mediaCount: 0,
                linkCount: 0,
            },
            createdAt: "2026-12-01T00:00:00.000Z",
        },
        contentText: "Content",
        readingMode: "representation",
        evidenceStatus: "available",
    }));
    const hasPendingForRevision = vi.fn<PostIngestKnowledgeDeps["candidates"]["hasPendingForRevision"]>(
        async () => false,
    );
    const recordSkipEvent = vi.fn<PostIngestKnowledgeDeps["recordSkipEvent"]>(async () => undefined);
    const warn = vi.fn();
    const logger: LoggerPort = { ...noopLogger, warn };

    const deps: PostIngestKnowledgeDeps = {
        storyAgentControl: { enqueue },
        systemConfig: { getDefaultModelId, getModelSelection },
        stories: { readForAutoKnowledge },
        content: { structuredContent },
        candidates: { hasPendingForRevision },
        recordSkipEvent,
        logger,
        ...overrides,
    };
    const service = new PostIngestKnowledgeService(deps);
    return {
        service,
        enqueue,
        getDefaultModelId,
        getModelSelection,
        readForAutoKnowledge,
        structuredContent,
        hasPendingForRevision,
        recordSkipEvent,
        warn,
    };
}

describe("PostIngestKnowledgeService", () => {
    it("skips immediately when policy is disabled", async () => {
        const h = makeHarness();
        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-1",
            policy: makePolicy({ enabled: false }),
            candidates: [makeCandidate("story-1", "created")],
        });
        expect(result).toEqual({
            status: "skipped_disabled",
            enqueuedRunIds: [],
            enqueuedStoryIds: [],
            skippedStoryCount: 0,
            cappedStoryCount: 0,
        });
        expect(h.getDefaultModelId).not.toHaveBeenCalled();
        expect(h.readForAutoKnowledge).not.toHaveBeenCalled();
        expect(h.enqueue).not.toHaveBeenCalled();
        expect(h.recordSkipEvent).not.toHaveBeenCalled();
    });

    it("filters revised candidates according to includeRevised and deduplicates by storyId", async () => {
        const h1 = makeHarness();
        const res1 = await h1.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-1",
            policy: makePolicy({ includeRevised: false }),
            candidates: [makeCandidate("story-1", "revised")],
        });
        expect(res1).toEqual({
            status: "skipped_no_candidates",
            enqueuedRunIds: [],
            enqueuedStoryIds: [],
            skippedStoryCount: 0,
            cappedStoryCount: 0,
        });
        expect(h1.enqueue).not.toHaveBeenCalled();

        const h2 = makeHarness();
        const res2 = await h2.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-2",
            policy: makePolicy({ includeRevised: true }),
            candidates: [
                makeCandidate("story-1", "revised", 1),
                makeCandidate("story-1", "created", 2),
                makeCandidate("story-2", "created", 1),
            ],
        });
        expect(res2).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1", "run-agent-2"],
            enqueuedStoryIds: ["story-1", "story-2"],
            skippedStoryCount: 0,
            cappedStoryCount: 0,
        });
        expect(h2.enqueue).toHaveBeenCalledTimes(2);
    });

    it("caps stories to maxStoriesPerRun and reports cappedStoryCount", async () => {
        const h = makeHarness();
        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-cap",
            policy: makePolicy({ maxStoriesPerRun: 2 }),
            candidates: [
                makeCandidate("story-1"),
                makeCandidate("story-2"),
                makeCandidate("story-3"),
                makeCandidate("story-4"),
            ],
        });
        expect(result).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1", "run-agent-2"],
            enqueuedStoryIds: ["story-1", "story-2"],
            skippedStoryCount: 0,
            cappedStoryCount: 2,
        });
        expect(h.readForAutoKnowledge).toHaveBeenCalledTimes(2);
    });

    it("skips missing stories and historical shells", async () => {
        const h = makeHarness({
            stories: {
                readForAutoKnowledge: vi.fn(async (storyId) => {
                    if (storyId === "story-missing") return null;
                    if (storyId === "story-shell") {
                        return {
                            storyId,
                            storyRevisionId: "srev-shell",
                            isHistoricalShell: true,
                            entryRevisionIds: ["er-shell"],
                        };
                    }
                    return {
                        storyId,
                        storyRevisionId: `srev-${storyId}`,
                        isHistoricalShell: false,
                        entryRevisionIds: [`er-${storyId}`],
                    };
                }),
            },
        });
        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-shell",
            policy: makePolicy({ maxStoriesPerRun: 5 }),
            candidates: [
                makeCandidate("story-missing"),
                makeCandidate("story-shell"),
                makeCandidate("story-ok"),
            ],
        });
        expect(result).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1"],
            enqueuedStoryIds: ["story-ok"],
            skippedStoryCount: 2,
            cappedStoryCount: 0,
        });
    });

    it("skips stories that already have a pending candidate for the current revision and task", async () => {
        const h = makeHarness({
            candidates: {
                hasPendingForRevision: vi.fn(async (storyId) => storyId === "story-dup"),
            },
        });
        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-pending",
            policy: makePolicy(),
            candidates: [makeCandidate("story-dup"), makeCandidate("story-fresh")],
        });
        expect(result).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1"],
            enqueuedStoryIds: ["story-fresh"],
            skippedStoryCount: 1,
            cappedStoryCount: 0,
        });
        expect(h.enqueue).toHaveBeenCalledTimes(1);
        expect(h.enqueue.mock.calls[0]![0].storyId).toBe("story-fresh");
    });

    it("requires at least 2 valid sources for story.extract-relations", async () => {
        const h = makeHarness({
            stories: {
                readForAutoKnowledge: vi.fn(async (storyId) => ({
                    storyId,
                    storyRevisionId: `srev-${storyId}`,
                    isHistoricalShell: false,
                    entryRevisionIds: storyId === "story-one"
                        ? ["er-only", "er-failed"]
                        : ["er-a", "er-b"],
                })),
            },
        });
        const baseStructured = h.structuredContent.getMockImplementation()!;
        h.structuredContent.mockImplementation(async (target, auth) => {
            if (target.entryRevisionId === "er-failed") {
                const view = await baseStructured(target, auth);
                return {
                    ...view!,
                    representation: { ...view!.representation!, status: "failed" },
                };
            }
            return baseStructured(target, auth);
        });

        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-rel",
            policy: makePolicy({ task: "story.extract-relations" }),
            candidates: [makeCandidate("story-one"), makeCandidate("story-two")],
        });
        expect(result).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1"],
            enqueuedStoryIds: ["story-two"],
            skippedStoryCount: 1,
            cappedStoryCount: 0,
        });
        expect(h.enqueue).toHaveBeenCalledWith({
            storyId: "story-two",
            task: "story.extract-relations",
            sources: [
                { entryRevisionId: "er-a", representationVersion: 1 },
                { entryRevisionId: "er-b", representationVersion: 1 },
            ],
            idempotencyKey: "post-ingest:ingest-rel:story-two:story.extract-relations",
        });
    });

    it.each([
        { label: "null default model", modelId: null, providerState: "active" },
        { label: "missing model selection", modelId: "model-1", selectionNull: true, providerState: null },
        { label: "inactive provider", modelId: "model-1", providerState: "disabled" },
    ])("gracefully skips and records skip event on $label", async ({ modelId, selectionNull, providerState }) => {
        const h = makeHarness({
            systemConfig: {
                getDefaultModelId: vi.fn(async () => modelId),
                getModelSelection: vi.fn(async () => (selectionNull ? null : { providerState })),
            },
        });
        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-nomodel",
            policy: makePolicy(),
            candidates: [makeCandidate("story-1"), makeCandidate("story-2")],
        });
        expect(result).toEqual({
            status: "skipped_no_default_model",
            enqueuedRunIds: [],
            enqueuedStoryIds: [],
            skippedStoryCount: 2,
            cappedStoryCount: 0,
        });
        expect(h.recordSkipEvent).toHaveBeenCalledTimes(1);
        expect(h.recordSkipEvent).toHaveBeenCalledWith({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-nomodel",
            candidateStoryCount: 2,
            reason: "no_active_default_model",
        });
        expect(h.enqueue).not.toHaveBeenCalled();
    });

    it("isolates WorkflowHostError per story and continues remaining stories", async () => {
        const h = makeHarness();
        const defaultEnqueue = h.enqueue.getMockImplementation()!;
        h.enqueue.mockImplementation(async (input) => {
            if (input.storyId === "story-bad") {
                throw new WorkflowHostConflictError("conflict on story-bad");
            }
            return defaultEnqueue(input);
        });

        const result = await h.service.enqueueForIngestRun({
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-err",
            policy: makePolicy(),
            candidates: [makeCandidate("story-bad"), makeCandidate("story-good")],
        });
        expect(result).toEqual({
            status: "enqueued",
            enqueuedRunIds: ["run-agent-1"],
            enqueuedStoryIds: ["story-good"],
            skippedStoryCount: 1,
            cappedStoryCount: 0,
        });
        expect(h.warn).toHaveBeenCalledTimes(1);
    });

    it("fails closed when fence assertion rejects", async () => {
        const fence: HostActionExecutionFence = {
            workflowRunId: "ingest-fence",
            kernelRevision: 1,
            activity: {
                key: "knowledge.enqueue-post-ingest",
                path: "root",
                seq: 1,
                kind: "action",
                fingerprint: "fp",
            },
            jobId: "job-1",
            attempt: 1,
            jobLeaseToken: "jt",
            runLeaseToken: "rt",
        };
        const assertFence = vi.fn(async () => {
            throw new Error("Workflow Run fence lost or Kernel revision changed.");
        });
        const h = makeHarness({ assertFence });

        await expect(
            h.service.enqueueForIngestRun({
                planId: "plan-1",
                sourceId: "src-1",
                ingestWorkflowRunId: "ingest-fence",
                fence,
                policy: makePolicy(),
                candidates: [makeCandidate("story-1")],
            }),
        ).rejects.toThrow("fence lost");
        expect(assertFence).toHaveBeenCalledWith(fence);
        expect(h.getDefaultModelId).not.toHaveBeenCalled();
        expect(h.enqueue).not.toHaveBeenCalled();
    });

    it("uses deterministic idempotencyKey without modelId and preserves it across replay", async () => {
        const h = makeHarness();
        const input = {
            planId: "plan-1",
            sourceId: "src-1",
            ingestWorkflowRunId: "ingest-replay",
            policy: makePolicy({ task: "story.review-content-quality" }),
            candidates: [makeCandidate("story-1")],
        };

        await h.service.enqueueForIngestRun(input);
        await h.service.enqueueForIngestRun(input);

        expect(h.enqueue).toHaveBeenCalledTimes(2);
        for (const [callArg] of h.enqueue.mock.calls) {
            expect(callArg).toEqual({
                storyId: "story-1",
                task: "story.review-content-quality",
                sources: [{ entryRevisionId: "er-story-1-1", representationVersion: 1 }],
                idempotencyKey: "post-ingest:ingest-replay:story-1:story.review-content-quality",
            });
            expect("modelId" in callArg).toBe(false);
        }
    });
});
