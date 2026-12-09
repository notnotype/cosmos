import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    createLeaseFence,
    createWorkspaceTestHarness,
    customPublishInput,
    enqueueInput,
    publishInput,
    seedStoryWithRevision,
    seedTopicWithStory,
} from "./workspaces.fixtures.js";

const harness = createWorkspaceTestHarness("ws-adapter-");
beforeAll(() => harness.setup());
afterAll(() => harness.teardown());

describe("PrismaWorkspacesAdapter", () => {
    it("creates, lists, updates with CAS, and canonicalizes aliases on create/replace", async () => {
        await harness.database(async ({ prisma, adapter }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "Alpha" });
            await seedStoryWithRevision(prisma, { storyId: "story-2", revisionId: "story-rev-2", title: "Beta" });
            await prisma.storyAlias.create({ data: { id: "story-alias-1", canonicalStoryId: "story-1" } });

            const created = await adapter.createWorkspace({
                title: "  AI Dossier  ",
                description: "Tracking models",
                kind: "dossier",
                bindings: [{ targetType: "story", targetId: "story-alias-1", isPrimaryAnchor: true }],
            });

            expect(created.title).toBe("AI Dossier");
            expect(created.revision).toBe(1);
            expect(created.freshness).toBe("never_generated");
            expect(created.bindings).toHaveLength(1);
            expect(created.bindings[0]).toMatchObject({
                targetType: "story",
                targetId: "story-1",
                isPrimaryAnchor: true,
                targetTitle: "Alpha",
                targetAvailable: true,
            });
            expect(created.interactionState).toMatchObject({
                schemaVersion: 1,
                revision: 1,
                notes: "",
                checklist: [],
            });

            const listed = await adapter.listWorkspaces();
            expect(listed.items).toHaveLength(1);
            expect(listed.items[0]?.id).toBe(created.id);

            const updated = await adapter.updateWorkspace(created.id, {
                expectedRevision: 1,
                title: "AI Dossier v2",
                kind: "brief",
            });
            expect(updated.revision).toBe(2);
            expect(updated.kind).toBe("brief");

            await expect(
                adapter.updateWorkspace(created.id, { expectedRevision: 1, title: "Stale" }),
            ).rejects.toMatchObject({ code: "conflict" });

            await expect(
                adapter.replaceWorkspaceBindings(created.id, {
                    expectedRevision: 2,
                    bindings: [
                        { targetType: "story", targetId: "story-1" },
                        { targetType: "story", targetId: "story-alias-1" },
                    ],
                }),
            ).rejects.toMatchObject({ code: "conflict" });

            const replaced = await adapter.replaceWorkspaceBindings(created.id, {
                expectedRevision: 2,
                bindings: [{ targetType: "story", targetId: "story-2", isPrimaryAnchor: true }],
            });
            expect(replaced.revision).toBe(3);
            expect(replaced.bindings[0]).toMatchObject({ targetId: "story-2", targetTitle: "Beta" });
        });
    });

    it("rejects missing or historical-shell targets and prevents deleting with an active Run", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "Live" });
            await seedStoryWithRevision(prisma, { storyId: "shell-1", revisionId: "shell-rev-1", title: "Shell" });
            await prisma.storyReplacement.create({
                data: { storyId: "shell-1", successorStoryId: "story-1" },
            });

            await expect(
                adapter.createWorkspace({
                    title: "Bad shell",
                    kind: "dossier",
                    bindings: [{ targetType: "story", targetId: "shell-1" }],
                }),
            ).rejects.toMatchObject({ code: "not_found" });

            await expect(
                adapter.createWorkspace({
                    title: "Missing topic",
                    kind: "dossier",
                    bindings: [{ targetType: "topic", targetId: "missing-topic" }],
                }),
            ).rejects.toMatchObject({ code: "not_found" });

            const workspace = await adapter.createWorkspace({
                title: "Active Workspace",
                kind: "learning",
                bindings: [{ targetType: "story", targetId: "story-1" }],
            });
            const enqueued = await synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id));
            await expect(adapter.deleteWorkspace(workspace.id)).rejects.toMatchObject({ code: "conflict" });

            await prisma.workflowRun.update({
                where: { id: enqueued.run.runId },
                data: { status: "cancelled" },
            });
            await expect(adapter.deleteWorkspace(workspace.id)).resolves.toEqual({
                ok: true,
                workspaceId: workspace.id,
            });
            await expect(adapter.getWorkspace(workspace.id)).rejects.toMatchObject({ code: "not_found" });
        });
    });

    it("persists interaction state independently with CAS without mutating Workspace revision", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            const workspace = await adapter.createWorkspace({
                title: "Study",
                kind: "learning",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
            });
            const enqueued = await synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id));
            const fence = await createLeaseFence(prisma, enqueued.run.runId);
            await synthesis.publishWorkspaceRevision(publishInput(fence));

            const now = new Date().toISOString();
            const saved = await adapter.updateInteractionState(workspace.id, {
                expectedRevision: 1,
                notes: "My study notes",
                checklist: [{ id: "item-1", text: "Read section 1", done: true, updatedAt: now }],
            });
            expect(saved.revision).toBe(2);
            expect(saved.notes).toBe("My study notes");
            expect(saved.checklist).toHaveLength(1);

            await expect(
                adapter.updateInteractionState(workspace.id, {
                    expectedRevision: 1,
                    notes: "Stale",
                    checklist: [],
                }),
            ).rejects.toMatchObject({ code: "conflict" });

            const detail = await adapter.getWorkspace(workspace.id);
            expect(detail.revision).toBe(1);
            expect(detail.currentRevision?.revision).toBe(1);
            expect(detail.interactionState.revision).toBe(2);
        });
    });

    it("tracks freshness across never_generated, up_to_date, and stale transitions", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            await seedTopicWithStory(prisma, { topicId: "topic-1", title: "Topic", storyId: "story-1" });

            const workspace = await adapter.createWorkspace({
                title: "Tracked",
                kind: "dossier",
                bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
            });
            expect((await adapter.getWorkspace(workspace.id)).freshness).toBe("never_generated");

            const projection = {
                bindings: [{ targetType: "topic" as const, targetId: "topic-1", isPrimaryAnchor: true }],
                stories: [{ storyId: "story-1", storyRevisionId: "story-rev-1", title: "One" }],
                sources: [
                    {
                        storyId: "story-1",
                        storyRevisionId: "story-rev-1",
                        entryId: "entry-1",
                        entryRevisionId: "entry-rev-1",
                        representationVersion: 1,
                        blockIds: ["b1"],
                        includedCharacterCount: 10,
                        truncated: false,
                        omitted: false,
                        reason: null,
                    },
                ],
                omittedStoryCount: 0,
                omittedSourceCount: 0,
            };
            const enqueued = await synthesis.enqueueWorkspaceSynthesis(enqueueInput(workspace.id, "k1", projection));
            const fence = await createLeaseFence(prisma, enqueued.run.runId);
            await synthesis.publishWorkspaceRevision(publishInput(fence));
            expect((await adapter.getWorkspace(workspace.id)).freshness).toBe("up_to_date");

            // Story gets a new StoryRevision -> stale
            await prisma.storyRevision.create({
                data: { id: "story-rev-2", storyId: "story-1", revision: 2, title: "One updated" },
            });
            await prisma.story.update({
                where: { id: "story-1" },
                data: { currentRevisionId: "story-rev-2" },
            });
            expect((await adapter.getWorkspace(workspace.id)).freshness).toBe("stale");
        });
    });

    it("creates, reads, updates, and clears refreshPolicy with CAS conflict checks", async () => {
        await harness.database(async ({ adapter }) => {
            const created = await adapter.createWorkspace({
                title: "Auto Refresh",
                kind: "dossier",
                refreshPolicy: { enabled: true, intervalMs: 3_600_000, onlyWhenStale: false },
            });
            expect(created.refreshPolicy).toEqual({
                enabled: true,
                intervalMs: 3_600_000,
                onlyWhenStale: false,
            });

            const listed = await adapter.listWorkspaces();
            expect(listed.items[0]?.refreshPolicy).toEqual({
                enabled: true,
                intervalMs: 3_600_000,
                onlyWhenStale: false,
            });

            const updated = await adapter.updateWorkspace(created.id, {
                expectedRevision: 1,
                refreshPolicy: { enabled: false, intervalMs: 7_200_000, onlyWhenStale: true },
            });
            expect(updated.revision).toBe(2);
            expect(updated.refreshPolicy).toEqual({
                enabled: false,
                intervalMs: 7_200_000,
                onlyWhenStale: true,
            });

            await expect(
                adapter.updateWorkspace(created.id, {
                    expectedRevision: 1,
                    refreshPolicy: null,
                }),
            ).rejects.toMatchObject({ code: "conflict" });

            const cleared = await adapter.updateWorkspace(created.id, {
                expectedRevision: 2,
                refreshPolicy: null,
            });
            expect(cleared.revision).toBe(3);
            expect(cleared.refreshPolicy).toBeNull();
        });
    });

    it("lists scheduled refresh targets filtering disabled/deleted/corrupt rows and reporting freshness, active run, bindings, and lastRunAt", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "One" });
            await seedTopicWithStory(prisma, { topicId: "topic-1", title: "Topic", storyId: "story-1" });

            const neverGenerated = await adapter.createWorkspace({
                title: "Never Generated",
                kind: "dossier",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
                refreshPolicy: { enabled: true, intervalMs: 60_000, onlyWhenStale: true },
            });
            const activeAndUpToDate = await adapter.createWorkspace({
                title: "Active Then Up To Date",
                kind: "dossier",
                bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
                refreshPolicy: { enabled: true, intervalMs: 120_000, onlyWhenStale: false },
            });
            await adapter.createWorkspace({
                title: "Disabled",
                kind: "dossier",
                refreshPolicy: { enabled: false, intervalMs: 60_000, onlyWhenStale: true },
            });
            const deletedWs = await adapter.createWorkspace({
                title: "Deleted",
                kind: "dossier",
                refreshPolicy: { enabled: true, intervalMs: 60_000, onlyWhenStale: true },
            });
            await adapter.deleteWorkspace(deletedWs.id);
            const corruptWs = await adapter.createWorkspace({
                title: "Corrupt",
                kind: "dossier",
            });
            await prisma.workspace.update({
                where: { id: corruptWs.id },
                data: { refreshPolicyJson: "{not-valid-json" },
            });

            // Initial: never_generated & activeAndUpToDate (never run yet)
            const initialTargets = await adapter.listScheduledRefreshTargets();
            expect(initialTargets).toHaveLength(2);
            expect(initialTargets.find((t) => t.workspaceId === neverGenerated.id)).toEqual({
                workspaceId: neverGenerated.id,
                intervalMs: 60_000,
                onlyWhenStale: true,
                freshness: "never_generated",
                hasActiveRun: false,
                bindingCount: 1,
                lastRunAt: null,
            });

            // Enqueue active run -> hasActiveRun: true, lastRunAt uses run.createdAt
            const projection = {
                bindings: [{ targetType: "topic" as const, targetId: "topic-1", isPrimaryAnchor: true }],
                stories: [{ storyId: "story-1", storyRevisionId: "story-rev-1", title: "One" }],
                sources: [
                    {
                        storyId: "story-1",
                        storyRevisionId: "story-rev-1",
                        entryId: "entry-1",
                        entryRevisionId: "entry-rev-1",
                        representationVersion: 1,
                        blockIds: ["b1"],
                        includedCharacterCount: 10,
                        truncated: false,
                        omitted: false,
                        reason: null,
                    },
                ],
                omittedStoryCount: 0,
                omittedSourceCount: 0,
            };
            const enqueued = await synthesis.enqueueWorkspaceSynthesis(
                enqueueInput(activeAndUpToDate.id, "sched-k1", projection),
            );
            const whileActive = await adapter.listScheduledRefreshTargets();
            expect(whileActive.find((t) => t.workspaceId === activeAndUpToDate.id)).toEqual({
                workspaceId: activeAndUpToDate.id,
                intervalMs: 120_000,
                onlyWhenStale: false,
                freshness: "never_generated",
                hasActiveRun: true,
                bindingCount: 1,
                lastRunAt: enqueued.run.createdAt,
            });

            // Publish & complete run -> hasActiveRun: false, freshness: up_to_date, lastRunAt: finishedAt
            const fence = await createLeaseFence(prisma, enqueued.run.runId);
            await synthesis.publishWorkspaceRevision(publishInput(fence));
            const finishedAt = new Date("2026-12-08T10:00:00.000Z");
            await prisma.workflowRun.update({
                where: { id: enqueued.run.runId },
                data: { status: "completed", finishedAt },
            });
            const afterPublish = await adapter.listScheduledRefreshTargets();
            expect(afterPublish.find((t) => t.workspaceId === activeAndUpToDate.id)).toEqual({
                workspaceId: activeAndUpToDate.id,
                intervalMs: 120_000,
                onlyWhenStale: false,
                freshness: "up_to_date",
                hasActiveRun: false,
                bindingCount: 1,
                lastRunAt: finishedAt.toISOString(),
            });

            // Advance story revision -> freshness: stale
            await prisma.storyRevision.create({
                data: { id: "story-rev-2", storyId: "story-1", revision: 2, title: "Updated" },
            });
            await prisma.story.update({
                where: { id: "story-1" },
                data: { currentRevisionId: "story-rev-2" },
            });
            const afterStale = await adapter.listScheduledRefreshTargets();
            expect(afterStale.find((t) => t.workspaceId === activeAndUpToDate.id)?.freshness).toBe("stale");
        });
    });

    it("creates a custom workspace, persists custom_html revision with empty sections, and projects it on getWorkspace", async () => {
        await harness.database(async ({ prisma, adapter, synthesis }) => {
            await seedStoryWithRevision(prisma, { storyId: "story-1", revisionId: "story-rev-1", title: "Alpha" });
            const created = await adapter.createWorkspace({
                title: "Custom Interactive Workspace",
                description: "Interactive explorer",
                kind: "custom",
                bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
            });
            expect(created.kind).toBe("custom");
            expect(created.freshness).toBe("never_generated");

            const enqueued = await synthesis.enqueueWorkspaceSynthesis(
                enqueueInput(created.id, "custom-k1", undefined, "custom"),
            );
            const fence = await createLeaseFence(prisma, enqueued.run.runId);
            const customInput = customPublishInput(fence);
            const published = await synthesis.publishWorkspaceRevision(customInput);

            expect(published.renderMode).toBe("custom_html");
            expect(published.sections).toEqual([]);
            expect(published.customPage).toEqual(customInput.customPage);

            const detail = await adapter.getWorkspace(created.id);
            expect(detail.kind).toBe("custom");
            expect(detail.freshness).toBe("up_to_date");
            expect(detail.latestRevision?.renderMode).toBe("custom_html");
            expect(detail.currentRevision?.renderMode).toBe("custom_html");
            expect(detail.currentRevision?.sections).toEqual([]);
            expect(detail.currentRevision?.customPage).toEqual(customInput.customPage);
        });
    });
});
