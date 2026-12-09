import { afterEach, expect, it, vi } from "vitest";
import { configuredModelSnapshotSchema } from "@cosmos/api-views";
import { PrismaStoryAgentFailureCodeReader } from "@cosmos/backend";
import {
    PrismaWorkspaceSynthesisAdapter,
    PrismaWorkspacesAdapter,
    WorkspaceSynthesisWorkflowControl,
    createWorkspaceArtifactPublishAction,
    createWorkspaceBindingTargetResolver,
    createWorkspaceStoryReader,
    createWorkspaceSynthesisWorkflowDefinition,
} from "../../src/modules/workspaces/index.js";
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
        createdAt: "2026-12-01T00:00:00.000Z",
        updatedAt: "2026-12-01T00:00:00.000Z",
    });
    return {
        getDefaultModelId: async () => modelId,
        getStoryAgentTimeoutSeconds: async () => 300,
        getModelSelection: async (selectedId: string) =>
            selectedId === modelId ? { model, providerState: "active" } : null,
    };
}

async function seedStoryWithContent(
    prisma: Parameters<Parameters<typeof withRepository>[1]>[0]["prisma"],
    input: {
        storyId: string;
        storyTitle: string;
        sourceId: string;
        entryId: string;
        entryRevisionId: string;
        text: string;
    },
): Promise<void> {
    await prisma.story.create({
        data: { id: input.storyId, kind: "document" },
    });
    const storyRevId = `srev-${input.storyId}`;
    await prisma.storyRevision.create({
        data: {
            id: storyRevId,
            storyId: input.storyId,
            revision: 1,
            fingerprint: `fp-${input.storyId}`,
            title: input.storyTitle,
            summary: null,
        },
    });
    await prisma.story.update({
        where: { id: input.storyId },
        data: { currentRevisionId: storyRevId },
    });
    await prisma.entry.create({
        data: {
            id: input.entryId,
            sourceInstanceId: input.sourceId,
            canonicalExternalId: input.entryId,
            storyId: input.storyId,
        },
    });
    const observation = await prisma.observation.create({
        data: {
            sourceInstanceId: input.sourceId,
            externalKey: input.entryId,
            sourceLocatorJson: "{}",
        },
    });
    await prisma.entryRevision.create({
        data: {
            id: input.entryRevisionId,
            entryId: input.entryId,
            revision: 1,
            title: input.storyTitle,
            contentText: input.text,
            contentFingerprint: `hash-${input.entryId}`,
            evidenceObservationId: observation.id,
        },
    });
    const repId = `rep-${input.entryRevisionId}`;
    await prisma.contentRepresentation.create({
        data: {
            id: repId,
            entryRevisionId: input.entryRevisionId,
            representationVersion: 1,
            parserVersion: "fixture",
            status: "complete",
            blocksJson: JSON.stringify([
                {
                    id: "b1",
                    type: "paragraph",
                    data: { inlines: [{ type: "text", text: input.text }] },
                },
            ]),
            contentText: input.text,
            qualitySignalsJson: "{}",
        },
    });
    await prisma.entry.update({
        where: { id: input.entryId },
        data: { currentRevisionId: input.entryRevisionId },
    });
    await prisma.entryRevision.update({
        where: { id: input.entryRevisionId },
        data: { currentRepresentationId: repId },
    });
}

function makeReportJson(
    headline: string,
    citation: { entryId: string; entryRevisionId: string },
): string {
    return JSON.stringify({
        headline,
        sections: [
            {
                heading: "Key Findings",
                kind: "fact",
                blocks: [
                    {
                        type: "paragraph",
                        data: { inlines: [{ type: "text", text: `${headline} factual finding.` }] },
                    },
                ],
                evidence: [
                    {
                        entryId: citation.entryId,
                        entryRevisionId: citation.entryRevisionId,
                        representationVersion: 1,
                        blockId: "b1",
                    },
                ],
            },
            {
                heading: "Synthesis Assessment",
                kind: "opinion",
                blocks: [
                    {
                        type: "paragraph",
                        data: { inlines: [{ type: "text", text: `${headline} agent synthesis.` }] },
                    },
                ],
                evidence: [],
            },
        ],
    });
}

it("executes durable workspace synthesis across multi-source bindings, failure preservation, stale refresh, and queued cancellation", async () => {
    await withRepository("workspace-synthesis-e2e", async (repository) => {
        const { prisma } = repository;
        const journalRows = await prisma.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode");
        expect(journalRows[0]?.journal_mode?.toLowerCase()).toBe("wal");

        const sourceMain = await prisma.sourceInstance.create({
            data: { name: "Main Source", kind: "rss", sourceDefinitionRef: "rss@1", operationId: "fetch", configJson: "{}" },
        });
        const sourceView = await prisma.sourceInstance.create({
            data: { name: "Saved View Source", kind: "rss", sourceDefinitionRef: "rss@1", operationId: "fetch", configJson: "{}" },
        });

        await seedStoryWithContent(prisma, {
            storyId: "story-topic-1",
            storyTitle: "Topic Story One",
            sourceId: sourceMain.id,
            entryId: "entry-topic-1",
            entryRevisionId: "er-topic-1",
            text: "First topic story evidence body.",
        });
        await seedStoryWithContent(prisma, {
            storyId: "story-topic-2",
            storyTitle: "Topic Story Two",
            sourceId: sourceMain.id,
            entryId: "entry-topic-2",
            entryRevisionId: "er-topic-2",
            text: "Second topic story evidence body.",
        });
        await seedStoryWithContent(prisma, {
            storyId: "story-standalone",
            storyTitle: "Standalone Story",
            sourceId: sourceMain.id,
            entryId: "entry-standalone",
            entryRevisionId: "er-standalone",
            text: "Standalone story evidence body.",
        });
        await seedStoryWithContent(prisma, {
            storyId: "story-saved-view",
            storyTitle: "Saved View Story",
            sourceId: sourceView.id,
            entryId: "entry-saved-view",
            entryRevisionId: "er-saved-view",
            text: "Saved view story evidence body.",
        });

        const topic = await repository.core.adapters.topics.createTopic({
            title: "Core Topic",
            purpose: "Track core stories",
            scope: null,
        });
        if (!topic) {
            throw new Error("Expected topic to be created");
        }
        await repository.core.adapters.topicMemberships.addTopicMember({
            topicId: topic.topic.id,
            storyId: "story-topic-1",
            role: "core",
        });
        await repository.core.adapters.topicMemberships.addTopicMember({
            topicId: topic.topic.id,
            storyId: "story-topic-2",
            role: "core",
        });

        const savedView = await repository.core.adapters.savedViews.createSavedView({
            name: "View Source Filter",
            conditions: { sourceId: sourceView.id },
        });

        const targetResolver = createWorkspaceBindingTargetResolver({
            prisma,
            storyRead: repository.core.adapters.storyRead,
            topics: repository.core.adapters.topics,
            contentSearch: repository.core.adapters.contentSearch,
        });
        const workspaces = new PrismaWorkspacesAdapter(prisma, targetResolver);
        const synthesisStore = new PrismaWorkspaceSynthesisAdapter(prisma);
        const failureCodes = new PrismaStoryAgentFailureCodeReader(prisma);

        const modelId = "configured-workspace-model";
        const models = {
            resolve: vi.fn(async (id: string | null) =>
                id === modelId
                    ? {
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
                    }
                    : null),
        };

        let nextOutcome: { stopReason: "stop" | "length"; text: string } = {
            stopReason: "stop",
            text: makeReportJson("Workspace Synthesis v1", {
                entryId: "entry-topic-1",
                entryRevisionId: "er-topic-1",
            }),
        };

        const complete = vi.fn(async () => ({
            role: "assistant" as const,
            content: [{ type: "text" as const, text: nextOutcome.text }],
            api: "openai-completions" as const,
            provider: "synthetic-provider",
            model: "synthetic-model",
            usage: {
                input: 120,
                output: 60,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 180,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: nextOutcome.stopReason,
            timestamp: 0,
        }));

        const host = createWorkflowHost({
            prisma,
            blobs: repository.blobs,
            definitions: [createWorkspaceSynthesisWorkflowDefinition()],
            actions: [
                createWorkerAgentInvocationV2Action({
                    models,
                    secrets: {
                        read: async () => "synthetic-key",
                        put: async () => {
                            throw new Error("Unexpected write");
                        },
                        delete: async () => false,
                    },
                    client: { complete },
                }),
                createWorkspaceArtifactPublishAction(synthesisStore),
            ],
            leaseMs: 60_000,
            owner: "workspace-synthesis-e2e-host",
        });

        const control = new WorkspaceSynthesisWorkflowControl({
            store: synthesisStore,
            workspaces,
            workflows: host.store,
            targetResolver,
            stories: createWorkspaceStoryReader(repository.core.adapters.storyRead),
            content: repository.core.services.contentQuery,
            systemConfig: activeModelConfig(modelId),
            failureCodes,
        });

        // 1. Multi-source binding -> enqueue -> publish v1 -> event + up_to_date
        const created = await workspaces.createWorkspace({
            title: "Distributed Systems Dossier",
            description: "Ongoing tracking across topic, story, and saved view",
            kind: "dossier",
            bindings: [
                { targetType: "topic", targetId: topic.topic.id, isPrimaryAnchor: true },
                { targetType: "story", targetId: "story-standalone" },
                { targetType: "saved_view", targetId: savedView.id },
            ],
        });
        expect(created.freshness).toBe("never_generated");
        expect(created.bindings).toHaveLength(3);

        const queuedV1 = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-v1",
        });
        expect(queuedV1.status).toBe("queued");

        const terminalV1 = await drainWorkflow(host, queuedV1.runId);
        expect(terminalV1.status).toBe("completed");

        const genV1 = await control.getWorkspaceGeneration(created.id, queuedV1.runId);
        expect(genV1).toMatchObject({
            runId: queuedV1.runId,
            workspaceId: created.id,
            status: "completed",
            publishedRevision: 1,
            errorCode: null,
        });

        const afterV1 = await workspaces.getWorkspace(created.id);
        expect(afterV1.freshness).toBe("up_to_date");
        expect(afterV1.currentRevision?.revision).toBe(1);
        expect(afterV1.currentRevision?.headline).toBe("Workspace Synthesis v1");
        expect(afterV1.currentRevision?.input.stories.map((s) => s.storyId)).toEqual(
            expect.arrayContaining(["story-topic-1", "story-topic-2", "story-standalone", "story-saved-view"]),
        );

        const publishedEvent = await prisma.domainEvent.findFirst({
            where: {
                type: "workspace.revision_published.v1",
                aggregateType: "Workspace",
                aggregateId: created.id,
                workflowRunId: queuedV1.runId,
            },
        });
        expect(publishedEvent).not.toBeNull();

        // 2. Save user interaction state -> failed generations preserve v1 & interaction state
        const savedInteraction = await workspaces.updateInteractionState(created.id, {
            expectedRevision: afterV1.interactionState.revision,
            notes: "Keep watching consensus benchmarks.",
            checklist: [
                { id: "chk-1", text: "Verify primary topic citation", done: true, updatedAt: "2026-12-01T01:00:00.000Z" },
                { id: "chk-2", text: "Compare standalone story", done: false, updatedAt: "2026-12-01T01:05:00.000Z" },
            ],
        });
        expect(savedInteraction.checklist).toHaveLength(2);

        nextOutcome = { stopReason: "stop", text: "not valid json" };
        const queuedMalformed = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-fail-malformed",
        });
        expect((await drainWorkflow(host, queuedMalformed.runId)).status).toBe("failed");
        expect(await control.getWorkspaceGeneration(created.id, queuedMalformed.runId)).toMatchObject({
            status: "failed",
            publishedRevision: null,
            errorCode: "malformed_payload",
        });

        nextOutcome = {
            stopReason: "length",
            text: makeReportJson("Truncated", { entryId: "entry-topic-1", entryRevisionId: "er-topic-1" }),
        };
        const queuedBudget = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-fail-budget",
        });
        expect((await drainWorkflow(host, queuedBudget.runId)).status).toBe("failed");
        expect(await control.getWorkspaceGeneration(created.id, queuedBudget.runId)).toMatchObject({
            status: "failed",
            publishedRevision: null,
            errorCode: "budget_exhausted",
        });

        const afterFailures = await workspaces.getWorkspace(created.id);
        expect(afterFailures.currentRevision?.revision).toBe(1);
        expect(afterFailures.revisions).toHaveLength(1);
        expect(afterFailures.interactionState.notes).toBe("Keep watching consensus benchmarks.");
        expect(afterFailures.interactionState.checklist).toEqual(savedInteraction.checklist);

        // 3. Add new story to bound topic -> stale -> refresh publishes v2 -> v1 & interaction intact
        await seedStoryWithContent(prisma, {
            storyId: "story-topic-3",
            storyTitle: "Topic Story Three",
            sourceId: sourceMain.id,
            entryId: "entry-topic-3",
            entryRevisionId: "er-topic-3",
            text: "Third topic story evidence body.",
        });
        await repository.core.adapters.topicMemberships.addTopicMember({
            topicId: topic.topic.id,
            storyId: "story-topic-3",
            role: "core",
        });

        const whenStale = await workspaces.getWorkspace(created.id);
        expect(whenStale.freshness).toBe("stale");

        nextOutcome = {
            stopReason: "stop",
            text: makeReportJson("Workspace Synthesis v2", {
                entryId: "entry-topic-3",
                entryRevisionId: "er-topic-3",
            }),
        };
        const queuedV2 = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-v2",
        });
        expect((await drainWorkflow(host, queuedV2.runId)).status).toBe("completed");

        const afterV2 = await workspaces.getWorkspace(created.id);
        expect(afterV2.freshness).toBe("up_to_date");
        expect(afterV2.currentRevision?.revision).toBe(2);
        expect(afterV2.currentRevision?.headline).toBe("Workspace Synthesis v2");
        expect(afterV2.revisions.map((rev) => rev.revision)).toEqual([2, 1]);
        expect(afterV2.interactionState.notes).toBe("Keep watching consensus benchmarks.");
        expect(afterV2.interactionState.checklist).toEqual(savedInteraction.checklist);

        const v1Preserved = await control.getWorkspaceRevision(created.id, 1);
        expect(v1Preserved.revision).toBe(1);
        expect(v1Preserved.headline).toBe("Workspace Synthesis v1");

        // 4. Cancel queued generation -> activeRunId cleared -> immediate re-enqueue succeeds
        const queuedToCancel = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-cancel",
        });
        expect(queuedToCancel.status).toBe("queued");

        const cancelled = await control.cancelWorkspaceGeneration(created.id, queuedToCancel.runId);
        expect(cancelled.status).toBe("cancelled");

        const wsRow = await prisma.workspace.findUniqueOrThrow({ where: { id: created.id } });
        expect(wsRow.activeRunId).toBeNull();
        expect(wsRow.activeStartedAt).toBeNull();

        const drainedCancelled = await drainWorkflow(host, queuedToCancel.runId);
        expect(drainedCancelled.status).toBe("cancelled");

        const immediateNext = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "ws-gen-after-cancel",
        });
        expect(immediateNext.status).toBe("queued");
    });
});

function makeCustomHtmlJson(
    headline: string,
    html: string,
    citation: { entryId: string; entryRevisionId: string },
): string {
    return JSON.stringify({
        headline,
        summary: `${headline} interactive summary`,
        html,
        evidence: [
            {
                entryId: citation.entryId,
                entryRevisionId: citation.entryRevisionId,
                representationVersion: 1,
                blockId: "b1",
            },
        ],
    });
}

it("executes durable custom_html workspace synthesis, rejects malicious HTML while preserving v1 and interaction state", async () => {
    await withRepository("workspace-custom-html-e2e", async (repository) => {
        const { prisma } = repository;
        const source = await prisma.sourceInstance.create({
            data: { name: "Custom Source", kind: "rss", sourceDefinitionRef: "rss@1", operationId: "fetch", configJson: "{}" },
        });
        await seedStoryWithContent(prisma, {
            storyId: "story-custom-1",
            storyTitle: "Custom Story One",
            sourceId: source.id,
            entryId: "entry-custom-1",
            entryRevisionId: "er-custom-1",
            text: "Primary custom workspace evidence body.",
        });

        const targetResolver = createWorkspaceBindingTargetResolver({
            prisma,
            storyRead: repository.core.adapters.storyRead,
            topics: repository.core.adapters.topics,
            contentSearch: repository.core.adapters.contentSearch,
        });
        const workspaces = new PrismaWorkspacesAdapter(prisma, targetResolver);
        const synthesisStore = new PrismaWorkspaceSynthesisAdapter(prisma);
        const failureCodes = new PrismaStoryAgentFailureCodeReader(prisma);

        const modelId = "configured-custom-model";
        const models = {
            resolve: vi.fn(async (id: string | null) =>
                id === modelId
                    ? {
                        modelId: "synthetic-model",
                        modelName: "Synthetic",
                        providerId: "synthetic-provider",
                        api: "openai-completions" as const,
                        baseUrl: "https://synthetic.invalid/v1",
                        contextWindow: 64_000,
                        maxOutputTokens: 12_000,
                        secretRef: "opaque-ref",
                        inputPricePerMillion: 0,
                        outputPricePerMillion: 0,
                    }
                    : null),
        };

        const validHtmlV1 = [
            "<!DOCTYPE html>",
            "<html><head><style>body{font-family:system-ui;}</style></head>",
            '<body><a href="#sec">Section</a><section id="sec"><button id="b">Toggle</button></section>',
            '<img src="data:image/png;base64,iVBORw0KGgo=" alt="dot">',
            '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
            '<script>document.getElementById("b").onclick = () => {};</script>',
            "</body></html>",
        ].join("");
        const validHtmlV2 = "<!DOCTYPE html><html><body><main>Updated v2</main></body></html>";

        let nextText = makeCustomHtmlJson("Custom App v1", validHtmlV1, {
            entryId: "entry-custom-1",
            entryRevisionId: "er-custom-1",
        });

        const complete = vi.fn(async () => ({
            role: "assistant" as const,
            content: [{ type: "text" as const, text: nextText }],
            api: "openai-completions" as const,
            provider: "synthetic-provider",
            model: "synthetic-model",
            usage: {
                input: 100,
                output: 200,
                cacheRead: 0,
                cacheWrite: 0,
                totalTokens: 300,
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: "stop" as const,
            timestamp: 0,
        }));

        const host = createWorkflowHost({
            prisma,
            blobs: repository.blobs,
            definitions: [createWorkspaceSynthesisWorkflowDefinition()],
            actions: [
                createWorkerAgentInvocationV2Action({
                    models,
                    secrets: {
                        read: async () => "synthetic-key",
                        put: async () => {
                            throw new Error("Unexpected write");
                        },
                        delete: async () => false,
                    },
                    client: { complete },
                }),
                createWorkspaceArtifactPublishAction(synthesisStore),
            ],
            leaseMs: 60_000,
            owner: "workspace-custom-html-host",
        });

        const control = new WorkspaceSynthesisWorkflowControl({
            store: synthesisStore,
            workspaces,
            workflows: host.store,
            targetResolver,
            stories: createWorkspaceStoryReader(repository.core.adapters.storyRead),
            content: repository.core.services.contentQuery,
            systemConfig: activeModelConfig(modelId),
            failureCodes,
        });

        const created = await workspaces.createWorkspace({
            title: "Custom Sandbox Workspace",
            description: "Interactive HTML view",
            kind: "custom",
            bindings: [{ targetType: "story", targetId: "story-custom-1", isPrimaryAnchor: true }],
        });
        const queuedV1 = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "custom-gen-v1",
        });
        expect((await drainWorkflow(host, queuedV1.runId)).status).toBe("completed");

        const afterV1 = await workspaces.getWorkspace(created.id);
        expect(afterV1.currentRevision?.renderMode).toBe("custom_html");
        expect(afterV1.currentRevision?.sections).toEqual([]);
        expect(afterV1.currentRevision?.customPage?.html).toBe(validHtmlV1);
        expect(afterV1.currentRevision?.customPage?.byteSize).toBe(Buffer.byteLength(validHtmlV1, "utf8"));

        const savedInteraction = await workspaces.updateInteractionState(created.id, {
            expectedRevision: afterV1.interactionState.revision,
            notes: "Keep custom sandbox notes",
            checklist: [{ id: "c1", text: "Check interactivity", done: true, updatedAt: "2026-12-09T00:00:00.000Z" }],
        });

        // Malicious HTML rejected non-retryably while preserving v1 and interaction state
        nextText = makeCustomHtmlJson(
            "Malicious Attempt",
            '<!DOCTYPE html><html><head><meta http-equiv="refresh" content="0;url=https://evil.example/"></head><body><script src="https://evil.example/a.js"></script></body></html>',
            { entryId: "entry-custom-1", entryRevisionId: "er-custom-1" },
        );
        const queuedMalicious = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "custom-gen-malicious",
        });
        expect((await drainWorkflow(host, queuedMalicious.runId)).status).toBe("failed");
        expect(await control.getWorkspaceGeneration(created.id, queuedMalicious.runId)).toMatchObject({
            status: "failed",
            publishedRevision: null,
            errorCode: "malformed_payload",
        });

        const afterMalicious = await workspaces.getWorkspace(created.id);
        expect(afterMalicious.currentRevision?.revision).toBe(1);
        expect(afterMalicious.currentRevision?.customPage?.html).toBe(validHtmlV1);
        expect(afterMalicious.interactionState.notes).toBe("Keep custom sandbox notes");
        expect(afterMalicious.interactionState.checklist).toEqual(savedInteraction.checklist);

        // Valid v2 succeeds and preserves v1
        nextText = makeCustomHtmlJson("Custom App v2", validHtmlV2, {
            entryId: "entry-custom-1",
            entryRevisionId: "er-custom-1",
        });
        const queuedV2 = await control.enqueueWorkspaceGeneration({
            workspaceId: created.id,
            idempotencyKey: "custom-gen-v2",
        });
        expect((await drainWorkflow(host, queuedV2.runId)).status).toBe("completed");

        const afterV2 = await workspaces.getWorkspace(created.id);
        expect(afterV2.currentRevision?.revision).toBe(2);
        expect(afterV2.currentRevision?.customPage?.html).toBe(validHtmlV2);
        expect((await control.getWorkspaceRevision(created.id, 1)).customPage?.html).toBe(validHtmlV1);
    });
});
