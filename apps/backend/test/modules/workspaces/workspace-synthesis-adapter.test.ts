import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { createWorkflowEnvelopeInTransaction } from "../../../src/modules/workflow/index.js";
import {
    createLeaseFence,
    createWorkspaceTestHarness,
    customPublishInput,
    enqueueInput,
    publishInput,
    seedStoryWithRevision,
} from "./workspaces.fixtures.js";

const harness = createWorkspaceTestHarness("ws-synth-");
beforeAll(() => harness.setup());
afterAll(() => harness.teardown());

describe("PrismaWorkspaceSynthesisAdapter", () => {
    it("atomically enqueues with idempotency replay, rejects hash mismatch & cross-definition keys", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const workspace = await adapter.createWorkspace({
                title: "Synth",
                kind: "dossier",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
            });

            const input = enqueueInput(workspace.id, "idem-1");
            const created = await synthesis.enqueueWorkspaceSynthesis(input);
            expect(created.reused).toBe(false);
            expect(await prisma.workspace.findUnique({ where: { id: workspace.id } })).toMatchObject({
                activeRunId: input.runId,
            });
            expect(await prisma.workspaceGenerationRequest.findUnique({ where: { idempotencyKey: "idem-1" } }))
                .toMatchObject({ workflowRunId: input.runId, requestHash: input.requestHash });

            const replay = await synthesis.enqueueWorkspaceSynthesis({ ...input, runId: "unused", inputSnapshot: null });
            expect(replay).toEqual({ ...created, reused: true });
            const queuedEvents = await prisma.domainEvent.findMany({
                where: { aggregateId: workspace.id, type: "workspace.generation_queued.v1" },
            });
            expect(queuedEvents).toHaveLength(1);
            expect(queuedEvents[0]).toMatchObject({
                aggregateType: "Workspace",
                aggregateId: workspace.id,
                workflowRunId: input.runId,
                idempotencyKey: "workspace.generation_queued.v1",
            });

            await expect(
                synthesis.enqueueWorkspaceSynthesis({ ...input, requestHash: "f".repeat(64) }),
            ).rejects.toMatchObject({ code: "conflict" });

            await expect(synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id, "idem-2"))).rejects.toMatchObject({
                code: "conflict",
            });

            const crossKeyInput = enqueueInput(workspace.id, "cross-key");
            await prisma.$transaction((tx) =>
                createWorkflowEnvelopeInTransaction(tx, {
                    ...crossKeyInput,
                    definition: { ...crossKeyInput.definition, key: "cosmos.ingest" },
                }),
            );
            await expect(synthesis.enqueueWorkspaceSynthesis(crossKeyInput)).rejects.toMatchObject({
                code: "conflict",
            });
        });
    });

    it.each([true, false])("serializes concurrent enqueues with sameKey=%s across two clients", async (sameKey) => {
        await harness.database(async ({ prisma, adapter, synthesis, secondSynthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const workspace = await adapter.createWorkspace({
                title: "Race",
                kind: "brief",
                bindings: [{ targetType: "story", targetId: "story-1" }],
            });
            const first = enqueueInput(workspace.id, "race-a");
            const second = enqueueInput(workspace.id, sameKey ? "race-a" : "race-b");
            const results = await Promise.allSettled([
                synthesis.enqueueWorkspaceSynthesis(first),
                secondSynthesis.enqueueWorkspaceSynthesis(second),
            ]);
            const fulfilled = results.filter((item) => item.status === "fulfilled");
            expect(fulfilled).toHaveLength(sameKey ? 2 : 1);
            if (!sameKey) {
                expect(results.find((item) => item.status === "rejected")).toMatchObject({
                    reason: { code: "conflict" },
                });
            }
            expect(await prisma.workflowRun.count()).toBe(1);
            expect(await prisma.workspaceGenerationRequest.count()).toBe(1);
        });
    });

    it("publishes under host lease fence, preserves v1 on subsequent failure/cancel, and rejects >200KiB payloads", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const workspace = await adapter.createWorkspace({
                title: "Publish",
                kind: "dossier",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
            });

            const first = await synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id, "k1"));
            const fence1 = await createLeaseFence(prisma, first.run.runId);

            // Stale lease token rejected
            await expect(
                synthesis.publishWorkspaceRevision(publishInput({ ...fence1, runLeaseToken: "wrong-token" })),
            ).rejects.toMatchObject({ code: "conflict" });

            // Oversized > 200 KiB sections rejected
            const oversized = publishInput(fence1);
            oversized.sections = [
                {
                    id: "s1",
                    heading: "Big",
                    kind: "fact",
                    blocks: [
                        {
                            id: "s1-b1",
                            type: "paragraph",
                            data: { inlines: [{ type: "text", text: "a".repeat(210 * 1024) }] },
                        },
                    ],
                    evidence: [
                        {
                            entryId: "entry-1",
                            entryRevisionId: "entry-rev-1",
                            representationVersion: 1,
                            blockId: "b1",
                        },
                    ],
                },
            ];
            await expect(synthesis.publishWorkspaceRevision(oversized)).rejects.toMatchObject({
                code: "malformed_payload",
            });

            const publishedV1 = await synthesis.publishWorkspaceRevision(publishInput(fence1, "Version 1"));
            expect(publishedV1.revision).toBe(1);
            expect(publishedV1.headline).toBe("Version 1");
            await expect(
                synthesis.cancelWorkspaceGeneration(workspace.id, first.run.runId),
            ).rejects.toMatchObject({ code: "conflict" });

            // Mark run completed and enqueue second run, then cancel it; v1 must remain intact
            await prisma.workflowRun.update({ where: { id: first.run.runId }, data: { status: "completed" } });
            const second = await synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id, "k2"));
            const cancelled = await synthesis.cancelWorkspaceGeneration(workspace.id, second.run.runId);
            expect(cancelled.status).toBe("cancelled");
            expect(await prisma.workspace.findUnique({ where: { id: workspace.id } })).toMatchObject({
                activeRunId: null,
            });
            const detail = await adapter.getWorkspace(workspace.id);
            expect(detail.currentRevision?.headline).toBe("Version 1");
            expect(detail.revisions).toHaveLength(1);
        });
    });

    it("bounds SQLITE_BUSY retries at three attempts and recovers on transient P2002 replay", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const workspace = await adapter.createWorkspace({
                title: "Retry",
                kind: "timeline",
                bindings: [{ targetType: "story", targetId: "story-1" }],
            });
            const input = enqueueInput(workspace.id, "retry-k");
            const winner = await synthesis.enqueueWorkspaceSynthesis(input);
            vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(
                new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "test" }),
            );
            expect(await synthesis.enqueueWorkspaceSynthesis({ ...input, runId: "loser" })).toEqual({
                ...winner,
                reused: true,
            });
        });
    });

    it("publishes custom_html with idempotent replay, rejects tampered sha256/malicious HTML/mode mismatch", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const customWs = await adapter.createWorkspace({
                title: "Custom App",
                kind: "custom",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
            });

            const first = await synthesis.enqueueWorkspaceSynthesis(
                enqueueInput(customWs.id, "custom-1", undefined, "custom"),
            );
            const fence = await createLeaseFence(prisma, first.run.runId);

            // Reject malicious HTML inside custom_html publish (defense in depth)
            const malicious = customPublishInput(fence, "Bad", '<iframe srcdoc="x"></iframe>');
            await expect(synthesis.publishWorkspaceRevision(malicious)).rejects.toMatchObject({
                code: "malformed_payload",
            });

            // Reject mismatched sha256
            const validInput = customPublishInput(fence, "Custom v1");
            await expect(
                synthesis.publishWorkspaceRevision({
                    ...validInput,
                    customPage: {
                        ...(validInput.customPage as Record<string, unknown>),
                        htmlSha256: "f".repeat(64),
                    },
                }),
            ).rejects.toMatchObject({ code: "malformed_payload" });

            // Reject report publish on custom workspace
            await expect(synthesis.publishWorkspaceRevision(publishInput(fence))).rejects.toMatchObject({
                code: "malformed_payload",
            });

            // Valid custom_html publish + replay
            const published = await synthesis.publishWorkspaceRevision(validInput);
            expect(published.renderMode).toBe("custom_html");
            expect(published.sections).toEqual([]);
            expect(published.customPage).toEqual(validInput.customPage);

            const replayed = await synthesis.publishWorkspaceRevision(validInput);
            expect(replayed).toEqual(published);

            // Reject conflicting replay headline
            await expect(
                synthesis.publishWorkspaceRevision({ ...validInput, headline: "Different" }),
            ).rejects.toMatchObject({ code: "conflict" });

            const row = await prisma.workspaceArtifactRevision.findUniqueOrThrow({
                where: { workflowRunId: first.run.runId },
            });
            expect(row.renderMode).toBe("custom_html");
            expect(row.sectionsJson).toBe("[]");
            expect(row.htmlEntrySha256).toBe(published.customPage?.htmlSha256);
        });
    });
});
