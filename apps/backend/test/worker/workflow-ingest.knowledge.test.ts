import { afterEach, describe, expect, it, vi } from "vitest";
import type { IngestConnector } from "@cosmos/plugin-sdk";
import type { NormalizedIngestItem } from "../../src/composition/index.js";
import { PrismaAgentModelResolver } from "../../src/modules/agent/index.js";
import {
    createStoryAgentSaveAction,
    createStoryAgentWorkflowDefinition,
} from "../../src/modules/story/index.js";
import { IngestWorkflowControlService } from "../../src/modules/workflow/application/workflow-control.js";
import { createWorkerAgentInvocationV2Action } from "../../src/worker/agent-action-v2.js";
import { createWorkflowHost } from "../../src/worker/workflow-host.js";
import {
    createIngestActions,
    createIngestWorkflowDefinition,
} from "../../src/worker/workflow-ingest.js";
import {
    cleanupTemporaryRoots,
    createFixtureSource,
    drainWorkflow,
    withRepository,
} from "./workflow-ingest.fixtures.js";

afterEach(cleanupTemporaryRoots);

function makeItem(index: number, revision = 1): NormalizedIngestItem {
    return {
        externalId: `knowledge-item-${index}`,
        title: revision === 1 ? `Article ${index}` : `Article ${index} revised`,
        summary: revision === 1 ? `Summary ${index}` : `Revised summary ${index}`,
        contentText: revision === 1
            ? `Original body text for article ${index}.`
            : `Revised body text for article ${index} v${revision}.`,
        webUrl: `https://example.test/articles/${index}`,
        kind: "article",
        publisher: null,
        metrics: null,
        publishedAt: null,
        updatedAt: null,
        sourceLocator: { provider: "fixture", item: `knowledge-item-${index}` },
        rawPayload: `<item id="knowledge-item-${index}" rev="${revision}" />`,
        assets: [],
    };
}

async function seedDefaultModel(repository: Parameters<Parameters<typeof withRepository>[1]>[0]) {
    const secretRef = "secret:provider-post-ingest";
    await repository.core.storage.secrets.put(secretRef, "synthetic-api-key");
    const provider = await repository.prisma.modelProvider.create({
        data: {
            id: "provider-post-ingest",
            name: "Synthetic Post-Ingest Provider",
            api: "openai-completions",
            baseUrl: "https://post-ingest.example.invalid/v1",
            secretRef,
            state: "active",
        },
    });
    const model = await repository.prisma.configuredModel.create({
        data: {
            id: "configured-model-post-ingest",
            providerId: provider.id,
            modelId: "synthetic-summary-model",
            name: "Synthetic Summary Model",
            contextWindow: 4_096,
            maxOutputTokens: 512,
            inputPricePerMillion: 1,
            outputPricePerMillion: 2,
            cacheWritePricePerMillion: 0,
            cacheReadPricePerMillion: 0,
            currency: "USD",
            tieredPricingEnabled: false,
            tieredPricingThreshold: null,
            highInputPricePerMillion: null,
            highOutputPricePerMillion: null,
            highCacheWritePricePerMillion: null,
            highCacheReadPricePerMillion: null,
        },
    });
    await repository.core.adapters.systemConfigRepo.updateConfig({ defaultModelId: model.id }, () => {});
    return { providerId: provider.id, modelId: model.id };
}

async function drainAllWorkflows(
    host: {
        runLane: { pollOnce(): Promise<unknown> };
        activityWorker: { pollOnce(): Promise<unknown> };
        completionDispatcher: { pollOnce(): Promise<unknown> };
    },
    prisma: { workflowRun: { count(args: { where: { status: { notIn: string[] } } }): Promise<number> } },
): Promise<void> {
    for (let tick = 0; tick < 120; tick += 1) {
        await host.runLane.pollOnce();
        await host.activityWorker.pollOnce();
        await host.completionDispatcher.pollOnce();
        const active = await prisma.workflowRun.count({
            where: { status: { notIn: ["completed", "failed", "cancelled"] } },
        });
        if (active === 0) return;
    }
    throw new Error("Workflow runs did not all reach a terminal state.");
}

describe("Worker post-ingest automatic knowledge loop", () => {
    it("enqueues story-agent runs up to maxStoriesPerRun, deduplicates unchanged reruns, and preserves ADR-0028 human truth on revisions", async () => {
        await withRepository("workflow-ingest-knowledge-loop", async (repository) => {
            await seedDefaultModel(repository);
            const source = await createFixtureSource(repository, "Auto knowledge RSS");
            const currentPlan = await repository.getCollectionPlan(source.planId);
            expect(currentPlan).not.toBeNull();
            const enabledPlan = await repository.updateCollectionPlan(source.planId, {
                baseRevisionId: currentPlan!.revisionId,
                knowledgePolicy: {
                    enabled: true,
                    task: "story.summarize",
                    maxStoriesPerRun: 2,
                    includeRevised: false,
                },
            });
            expect(enabledPlan.knowledgePolicy).toEqual({
                enabled: true,
                task: "story.summarize",
                maxStoriesPerRun: 2,
                includeRevised: false,
            });

            let nextItems: readonly NormalizedIngestItem[] = [makeItem(1), makeItem(2), makeItem(3)];
            let cursorIndex = 0;
            const connector: IngestConnector = {
                id: "fixture-rss",
                description: "Fixture connector",
                configVersion: "fixture-rss@1",
                capabilities: ["source:read"],
                validate: () => undefined,
                fetchItems: async () => {
                    cursorIndex += 1;
                    return {
                        items: nextItems,
                        nextCursor: `cursor-${cursorIndex}`,
                    };
                },
            };

            const complete = vi.fn(async () => ({
                role: "assistant" as const,
                content: [{
                    type: "text" as const,
                    text: JSON.stringify({
                        task: "story.summarize",
                        title: "Auto Suggested Title",
                        summary: "Auto generated summary from post-ingest workflow.",
                        keyFacts: [{ text: "Captured automatically after ingest.", evidence: [] }],
                    }),
                }],
                api: "openai-completions" as const,
                provider: "provider-post-ingest",
                model: "synthetic-summary-model",
                usage: {
                    input: 10,
                    output: 20,
                    cacheRead: 0,
                    cacheWrite: 0,
                    totalTokens: 30,
                    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                },
                stopReason: "stop" as const,
                timestamp: 0,
            }));

            const host = createWorkflowHost({
                prisma: repository.prisma,
                blobs: repository.blobs,
                definitions: [
                    createIngestWorkflowDefinition(),
                    createStoryAgentWorkflowDefinition(),
                ],
                actions: [
                    createWorkerAgentInvocationV2Action({
                        models: new PrismaAgentModelResolver(
                            repository.prisma,
                            repository.core.adapters.systemConfigRepo,
                        ),
                        secrets: repository.core.storage.secrets,
                        client: { complete },
                    }),
                    ...createIngestActions({
                        resolveConnector: () => connector,
                        blobs: repository.blobs,
                        domain: repository,
                        unchangedItems: repository,
                        knowledgeEnqueuer: repository.core.services.postIngestKnowledge,
                    }),
                    createStoryAgentSaveAction(repository.core.adapters.storyAgentCandidateRepo),
                ],
                owner: "knowledge-worker-1",
                leaseMs: 60_000,
            });
            const ingestControl = new IngestWorkflowControlService({
                store: host.store,
                getSourceExecutionSnapshot: async (sourceId) => (await repository.getSource(sourceId)) ?? null,
                getCheckpointSnapshot: (planId) => repository.getCheckpointSnapshot(planId),
            });

            // 1. First ingest: 3 articles persisted, checkpoint committed, capped at 2 story-agent runs.
            const firstRun = await ingestControl.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-knowledge-1",
            });
            await drainAllWorkflows(host, repository.prisma);

            const firstFinished = await host.store.loadWorkflowEnvelope(firstRun.runId);
            expect(firstFinished?.status).toBe("completed");
            expect(await repository.prisma.entry.count()).toBe(3);
            expect(await repository.prisma.story.count()).toBe(3);
            const checkpoint = await repository.getCheckpointSnapshot(source.planId);
            expect(checkpoint).toEqual({ cursor: "cursor-1", revision: 1 });

            const agentRunsAfterFirst = await repository.prisma.workflowRun.findMany({
                where: { definitionKey: "cosmos.story-agent" },
                orderBy: { createdAt: "asc" },
            });
            expect(agentRunsAfterFirst).toHaveLength(2);
            expect(agentRunsAfterFirst.every((run) => run.status === "completed")).toBe(true);

            const globalPending = await repository.core.services.storyAgentCandidates.listGlobal(
                { status: "pending" },
                { allowedProfiles: ["summary-only"] },
            );
            expect(globalPending).toHaveLength(2);
            const createdEvents = await repository.prisma.domainEvent.findMany({
                where: { type: "story.agent_candidate_created.v1" },
            });
            expect(createdEvents).toHaveLength(2);
            expect(complete).toHaveBeenCalledTimes(2);

            // 2. Unchanged rerun: 0 new story-agent runs enqueued.
            const secondRun = await ingestControl.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-knowledge-2",
            });
            await drainAllWorkflows(host, repository.prisma);
            expect((await host.store.loadWorkflowEnvelope(secondRun.runId))?.status).toBe("completed");
            expect(await repository.prisma.workflowRun.count({ where: { definitionKey: "cosmos.story-agent" } })).toBe(2);
            expect(complete).toHaveBeenCalledTimes(2);

            // 3. ADR-0028 human truth protection with includeRevised: true.
            const firstEntry = await repository.prisma.entry.findFirstOrThrow({
                where: { canonicalExternalId: { contains: "knowledge-item-1" } },
                select: { storyId: true },
            });
            const storyId = firstEntry.storyId!;
            const storyBefore = await repository.story(storyId);
            expect(storyBefore).not.toBeNull();
            const humanEdited = await repository.updateStoryRevision({
                storyId,
                baseRevisionId: storyBefore!.story.revisionId,
                title: "Human Verified Title",
                summary: "Human verified summary.",
                kind: "event",
                subtype: null,
                timeRange: null,
                keyFacts: [{ text: "Human truth must not be overwritten.", entryId: null }],
            });
            const humanRevisionId = humanEdited!.story.revisionId;

            await repository.updateCollectionPlan(source.planId, {
                baseRevisionId: enabledPlan.revisionId,
                knowledgePolicy: {
                    enabled: true,
                    task: "story.summarize",
                    maxStoriesPerRun: 2,
                    includeRevised: true,
                },
            });
            nextItems = [makeItem(1, 2)];

            const thirdRun = await ingestControl.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-knowledge-3",
            });
            await drainAllWorkflows(host, repository.prisma);
            expect((await host.store.loadWorkflowEnvelope(thirdRun.runId))?.status).toBe("completed");

            const storyAfter = await repository.story(storyId);
            expect(storyAfter?.story.revisionId).toBe(humanRevisionId);
            expect(storyAfter?.story.title).toBe("Human Verified Title");

            const skippedProjectionEvents = await repository.prisma.domainEvent.findMany({
                where: { type: "story.representation_projection_skipped.v1", aggregateId: storyId },
            });
            expect(skippedProjectionEvents.length).toBeGreaterThanOrEqual(1);

            const storyCandidates = await repository.core.adapters.storyAgentCandidateRepo.list(storyId);
            const humanRevPending = storyCandidates.filter(
                (record) => record.status === "pending" && record.candidate.storyRevisionId === humanRevisionId,
            );
            expect(humanRevPending).toHaveLength(1);
            expect(complete).toHaveBeenCalledTimes(3);
        });
    });

    it("degrades gracefully without blocking ingest when no default model is configured", async () => {
        await withRepository("workflow-ingest-knowledge-no-model", async (repository) => {
            await repository.core.adapters.systemConfigRepo.updateConfig({ defaultModelId: null }, () => {});
            const source = await createFixtureSource(repository, "Auto knowledge without default model");
            const currentPlan = await repository.getCollectionPlan(source.planId);
            await repository.updateCollectionPlan(source.planId, {
                baseRevisionId: currentPlan!.revisionId,
                knowledgePolicy: {
                    enabled: true,
                    task: "story.summarize",
                    maxStoriesPerRun: 3,
                    includeRevised: false,
                },
            });

            const connector: IngestConnector = {
                id: "fixture-rss",
                description: "Fixture connector",
                configVersion: "fixture-rss@1",
                capabilities: ["source:read"],
                validate: () => undefined,
                fetchItems: async () => ({
                    items: [makeItem(1), makeItem(2)],
                    nextCursor: "cursor-no-model",
                }),
            };

            const host = createWorkflowHost({
                prisma: repository.prisma,
                blobs: repository.blobs,
                definitions: [
                    createIngestWorkflowDefinition(),
                    createStoryAgentWorkflowDefinition(),
                ],
                actions: [
                    ...createIngestActions({
                        resolveConnector: () => connector,
                        blobs: repository.blobs,
                        domain: repository,
                        unchangedItems: repository,
                        knowledgeEnqueuer: repository.core.services.postIngestKnowledge,
                    }),
                    createStoryAgentSaveAction(repository.core.adapters.storyAgentCandidateRepo),
                ],
                owner: "knowledge-worker-no-model",
                leaseMs: 60_000,
            });
            const ingestControl = new IngestWorkflowControlService({
                store: host.store,
                getSourceExecutionSnapshot: async (sourceId) => (await repository.getSource(sourceId)) ?? null,
                getCheckpointSnapshot: (planId) => repository.getCheckpointSnapshot(planId),
            });

            const run = await ingestControl.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-no-model-1",
            });
            const finished = await drainWorkflow(host, run.runId);
            expect(finished.status).toBe("completed");

            expect(await repository.prisma.entry.count()).toBe(2);
            expect(await repository.prisma.story.count()).toBe(2);
            expect(await repository.getCheckpointSnapshot(source.planId)).toEqual({
                cursor: "cursor-no-model",
                revision: 1,
            });
            expect(await repository.prisma.workflowRun.count({ where: { definitionKey: "cosmos.story-agent" } })).toBe(0);

            const skipEvents = await repository.prisma.domainEvent.findMany({
                where: { type: "knowledge.auto_enqueue_skipped.v1", workflowRunId: run.runId },
            });
            expect(skipEvents).toHaveLength(1);
            expect(JSON.parse(skipEvents[0]!.payloadJson)).toEqual({
                planId: source.planId,
                sourceId: source.id,
                candidateStoryCount: 2,
                reason: "no_active_default_model",
            });
        });
    });
});
