import type { LoggerPort } from "@cosmos/plugin-sdk";
import {
    knowledgeEnqueuePostIngestOutputSchema,
    type KnowledgeEnqueuePostIngestInput,
    type KnowledgeEnqueuePostIngestOutput,
    type StoryAgentSourceBinding,
    type StoryAgentTask,
} from "@cosmos/api-views";
import type { ContentQuery } from "../../content/index.js";
import { WorkflowHostError, type HostActionExecutionFence } from "../../workflow/index.js";
import type { StoryAgentWorkflowControl } from "./story-agent-workflow-control.js";

export interface AutoKnowledgeStoryMeta {
    storyId: string;
    storyRevisionId: string;
    isHistoricalShell: boolean;
    entryRevisionIds: readonly string[];
}

export interface PostIngestKnowledgeSkipEvent {
    planId: string;
    sourceId: string;
    ingestWorkflowRunId: string;
    candidateStoryCount: number;
    reason: "no_active_default_model";
}

export interface PostIngestKnowledgeDeps {
    storyAgentControl: Pick<StoryAgentWorkflowControl, "enqueue">;
    systemConfig: {
        getDefaultModelId(): Promise<string | null>;
        getModelSelection(modelId: string): Promise<{ providerState: string | null } | null>;
    };
    stories: {
        readForAutoKnowledge(storyId: string): Promise<AutoKnowledgeStoryMeta | null>;
    };
    content: Pick<ContentQuery, "structuredContent">;
    candidates: {
        hasPendingForRevision(storyId: string, storyRevisionId: string, task: StoryAgentTask): Promise<boolean>;
    };
    recordSkipEvent(input: PostIngestKnowledgeSkipEvent): Promise<void>;
    assertFence?: (fence: HostActionExecutionFence) => Promise<void>;
    logger?: LoggerPort;
}

export type EnqueuePostIngestKnowledgeInput = KnowledgeEnqueuePostIngestInput & {
    ingestWorkflowRunId: string;
    fence?: HostActionExecutionFence;
};

export class PostIngestKnowledgeService {
    constructor(private readonly deps: PostIngestKnowledgeDeps) {}

    async enqueueForIngestRun(input: EnqueuePostIngestKnowledgeInput): Promise<KnowledgeEnqueuePostIngestOutput> {
        if (input.fence && this.deps.assertFence) {
            await this.deps.assertFence(input.fence);
        }

        if (!input.policy.enabled) {
            return knowledgeEnqueuePostIngestOutputSchema.parse({
                status: "skipped_disabled",
                enqueuedRunIds: [],
                enqueuedStoryIds: [],
                skippedStoryCount: 0,
                cappedStoryCount: 0,
            });
        }

        const seenStoryIds = new Set<string>();
        const uniqueStoryIds: string[] = [];
        for (const candidate of input.candidates) {
            const include =
                candidate.triggerReason === "created" ||
                (input.policy.includeRevised && candidate.triggerReason === "revised");
            if (!include || seenStoryIds.has(candidate.storyId)) {
                continue;
            }
            seenStoryIds.add(candidate.storyId);
            uniqueStoryIds.push(candidate.storyId);
        }

        if (uniqueStoryIds.length === 0) {
            return knowledgeEnqueuePostIngestOutputSchema.parse({
                status: "skipped_no_candidates",
                enqueuedRunIds: [],
                enqueuedStoryIds: [],
                skippedStoryCount: 0,
                cappedStoryCount: 0,
            });
        }

        const defaultModelId = await this.deps.systemConfig.getDefaultModelId();
        const selection = defaultModelId ? await this.deps.systemConfig.getModelSelection(defaultModelId) : null;
        if (!defaultModelId || !selection || selection.providerState !== "active") {
            await this.deps.recordSkipEvent({
                planId: input.planId,
                sourceId: input.sourceId,
                ingestWorkflowRunId: input.ingestWorkflowRunId,
                candidateStoryCount: uniqueStoryIds.length,
                reason: "no_active_default_model",
            });
            return knowledgeEnqueuePostIngestOutputSchema.parse({
                status: "skipped_no_default_model",
                enqueuedRunIds: [],
                enqueuedStoryIds: [],
                skippedStoryCount: uniqueStoryIds.length,
                cappedStoryCount: 0,
            });
        }

        const selected = uniqueStoryIds.slice(0, input.policy.maxStoriesPerRun);
        const cappedStoryCount = uniqueStoryIds.length - selected.length;
        const enqueuedRunIds: string[] = [];
        const enqueuedStoryIds: string[] = [];
        let skippedStoryCount = 0;

        for (const storyId of selected) {
            const meta = await this.deps.stories.readForAutoKnowledge(storyId);
            if (!meta || meta.isHistoricalShell) {
                skippedStoryCount += 1;
                continue;
            }

            if (await this.deps.candidates.hasPendingForRevision(meta.storyId, meta.storyRevisionId, input.policy.task)) {
                skippedStoryCount += 1;
                continue;
            }

            const sources: StoryAgentSourceBinding[] = [];
            for (const entryRevisionId of meta.entryRevisionIds) {
                try {
                    const view = await this.deps.content.structuredContent(
                        { entryRevisionId },
                        { allowedProfiles: ["structured-content"] },
                    );
                    if (view?.representation && view.representation.status !== "failed") {
                        sources.push({
                            entryRevisionId,
                            representationVersion: view.representation.representationVersion,
                        });
                    }
                } catch {
                    // Ignore individual entry content read errors so other sources remain usable.
                }
            }

            if (input.policy.task === "story.extract-relations" && sources.length < 2) {
                skippedStoryCount += 1;
                continue;
            }

            const idempotencyKey = `post-ingest:${input.ingestWorkflowRunId}:${meta.storyId}:${input.policy.task}`;
            try {
                const generation = await this.deps.storyAgentControl.enqueue({
                    storyId: meta.storyId,
                    task: input.policy.task,
                    sources,
                    idempotencyKey,
                });
                enqueuedRunIds.push(generation.runId);
                enqueuedStoryIds.push(meta.storyId);
            } catch (error) {
                if (error instanceof WorkflowHostError) {
                    this.deps.logger?.warn("knowledge.auto_enqueue_story_failed", {
                        storyId: meta.storyId,
                        task: input.policy.task,
                        ingestWorkflowRunId: input.ingestWorkflowRunId,
                        code: error.code,
                        message: error.message,
                    });
                    skippedStoryCount += 1;
                    continue;
                }
                throw error;
            }
        }

        return knowledgeEnqueuePostIngestOutputSchema.parse({
            status: "enqueued",
            enqueuedRunIds,
            enqueuedStoryIds,
            skippedStoryCount,
            cappedStoryCount,
        });
    }
}
