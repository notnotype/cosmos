import { afterEach, expect, it, vi } from "vitest";
import { configuredModelSnapshotSchema } from "@cosmos/api-views";
import {
    PrismaStoryAgentFailureCodeReader,
    PrismaStoryDeepReadAdapter,
    StoryDeepReadWorkflowControl,
    createStoryDeepReadPublishAction,
    createStoryDeepReadWorkflowDefinition,
} from "@cosmos/backend";
import { createWorkerAgentInvocationV2Action } from "../../src/worker/agent-action-v2.js";
import { createWorkflowHost } from "../../src/worker/workflow-host.js";
import { cleanupTemporaryRoots, drainWorkflow, withRepository } from "./workflow-ingest.fixtures.js";

afterEach(cleanupTemporaryRoots);

function activeModelConfig(modelId: string) {
    const model = configuredModelSnapshotSchema.parse({
        id: modelId,
        providerId: "synthetic-provider",
        modelId: "synthetic-model",
        name: "Synthetic",
        contextWindow: 64_000,
        maxOutputTokens: 6_000,
        version: 1,
        inputPricePerMillion: 0,
        outputPricePerMillion: 0,
        createdAt: "2026-11-19T00:00:00.000Z",
        updatedAt: "2026-11-19T00:00:00.000Z",
    });
    return {
        getDefaultModelId: async () => modelId,
        getStoryAgentTimeoutSeconds: async () => 300,
        getModelSelection: async (selectedId: string) =>
            selectedId === modelId ? { model, providerState: "active" } : null,
    };
}

it.each([
    {
        name: "length finishReason to budget_exhausted",
        stopReason: "length" as const,
        text: "truncated output",
        expectedErrorCode: "budget_exhausted",
        idempotencyKey: "deep-read-budget-exhausted",
    },
    {
        name: "invalid JSON output to malformed_payload",
        stopReason: "stop" as const,
        text: "NOT_VALID_JSON {{{ PRIVATE_MODEL_OUTPUT",
        expectedErrorCode: "malformed_payload",
        idempotencyKey: "deep-read-malformed-payload",
    },
])("maps $name in real workflow execution without publishing revisions", async ({
    stopReason,
    text,
    expectedErrorCode,
    idempotencyKey,
}) => {
    await withRepository(`story-deep-read-${expectedErrorCode}`, async (repository) => {
        await repository.prisma.story.create({ data: { id: "story", kind: "document" } });
        await repository.prisma.storyRevision.create({ data: { id: "story-revision", storyId: "story", title: "Original" } });
        await repository.prisma.story.update({ where: { id: "story" }, data: { currentRevisionId: "story-revision" } });

        const source = await repository.prisma.sourceInstance.create({
            data: { name: "Fixture", kind: "rss", sourceDefinitionRef: "rss@1", operationId: "fetch", configJson: "{}" },
        });
        await repository.prisma.entry.create({
            data: { id: "entry", sourceInstanceId: source.id, canonicalExternalId: "entry", storyId: "story" },
        });
        const observation = await repository.prisma.observation.create({
            data: { sourceInstanceId: source.id, externalKey: "entry", sourceLocatorJson: "{}" },
        });
        await repository.prisma.entryRevision.create({
            data: {
                id: "entry-revision",
                entryId: "entry",
                revision: 1,
                title: "Source",
                contentText: "Source body text",
                contentFingerprint: "hash",
                evidenceObservationId: observation.id,
            },
        });
        await repository.prisma.contentRepresentation.create({
            data: {
                id: "representation",
                entryRevisionId: "entry-revision",
                representationVersion: 1,
                parserVersion: "fixture",
                status: "complete",
                blocksJson: JSON.stringify([
                    { id: "b1", type: "paragraph", data: { inlines: [{ type: "text", text: "Source body text" }] } },
                ]),
                contentText: "Source body text",
                qualitySignalsJson: "{}",
            },
        });
        await repository.prisma.entry.update({ where: { id: "entry" }, data: { currentRevisionId: "entry-revision" } });
        await repository.prisma.entryRevision.update({
            where: { id: "entry-revision" },
            data: { currentRepresentationId: "representation" },
        });

        const store = new PrismaStoryDeepReadAdapter(repository.prisma, async (id) => id);
        const failureCodes = new PrismaStoryAgentFailureCodeReader(repository.prisma);
        const modelId = "configured-model-id";
        const models = {
            resolve: vi.fn(async (id: string | null) => id === modelId ? {
                modelId: "synthetic-model",
                modelName: "Synthetic",
                providerId: "synthetic-provider",
                api: "openai-completions" as const,
                baseUrl: "https://synthetic.invalid/v1",
                contextWindow: 64_000,
                maxOutputTokens: 6_000,
                secretRef: "opaque-ref",
                inputPricePerMillion: 0,
                outputPricePerMillion: 0,
            } : null),
        };
        const complete = vi.fn(async () => ({
            role: "assistant" as const,
            content: [{ type: "text" as const, text }],
            api: "openai-completions" as const,
            provider: "synthetic-provider",
            model: "synthetic-model",
            usage: {
                input: 10,
                output: 5,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 15,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason,
            timestamp: 0,
        }));

        const host = createWorkflowHost({
            prisma: repository.prisma,
            blobs: repository.blobs,
            definitions: [createStoryDeepReadWorkflowDefinition()],
            actions: [
                createWorkerAgentInvocationV2Action({
                    models,
                    secrets: {
                        read: async () => "synthetic-key",
                        put: async () => { throw new Error("Unexpected write"); },
                        delete: async () => false,
                    },
                    client: { complete },
                }),
                createStoryDeepReadPublishAction(store),
            ],
            leaseMs: 60_000,
            owner: "deep-read-e2e-error-host",
        });

        const control = new StoryDeepReadWorkflowControl({
            store,
            workflows: host.store,
            stories: {
                readStory: async (storyId) => storyId === "story" ? {
                    storyId: "story",
                    storyRevisionId: "story-revision",
                    sources: [{ entryId: "entry", entryRevisionId: "entry-revision", representationVersion: 1 }],
                } : null,
            },
            content: repository.core.services.contentQuery,
            systemConfig: activeModelConfig(modelId),
            failureCodes,
        });

        const queued = await control.enqueueStoryDeepRead({ storyId: "story", idempotencyKey });
        expect(queued.status).toBe("queued");

        const terminalRun = await drainWorkflow(host, queued.runId);
        expect(terminalRun.status).toBe("failed");

        const generation = await control.getDeepReadGeneration("story", queued.runId);
        expect(generation).toMatchObject({
            runId: queued.runId,
            storyId: "story",
            status: "failed",
            publishedRevision: null,
            errorCode: expectedErrorCode,
        });
        expect(generation.errorCode).not.toBe("generation_failed");
        expect(await repository.prisma.artifactRevision.count()).toBe(0);
    });
});
