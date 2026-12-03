import { describe, expect, it } from "vitest";
import type { NormalizedIngestItem } from "@cosmos/backend";
import { prepareContentItem } from "../../../src/modules/content/application/content-ingest.js";
import { createFixtureSource, withRepository } from "../../fixtures/storage-index.fixtures.js";

function item(): NormalizedIngestItem {
    return {
        title: "Article", summary: null, contentText: "old text", webUrl: null,
        kind: "article", publisher: null, metrics: null, publishedAt: null,
        sourceLocator: {}, rawPayload: "evidence", assets: [],
    };
}

describe("content ingest preparation", () => {
    it("discovers nested body media once without replacing existing acquisition state", () => {
        const input = item();
        input.contentSource = { format: "safe-html-input", html: "<blockquote>before<img src='https://example.test/a.png'>after</blockquote><img src='https://example.test/a.png'><audio src='https://example.test/a.mp3'></audio>" };
        input.assets = [{ kind: "image", sourceUrl: "https://example.test/a.png", status: "failed", mimeType: null, byteSize: null, content: null, errorCode: "timeout" }];
        const prepared = prepareContentItem(input);
        expect(prepared.item.assets).toHaveLength(2);
        expect(prepared.item.assets[0]).toEqual(input.assets[0]);
        expect(prepared.item.assets[1]).toMatchObject({ kind: "audio", status: "metadata_only", content: null });
        expect(prepared.item.contentText).toContain("before");
        expect(prepared.item.rawPayload).toBe("evidence");
        expect(input.contentText).toBe("old text");
        expect(input.assets).toHaveLength(1);
    });

    it("keeps a legacy plain-text source usable", () => {
        const prepared = prepareContentItem(item());
        expect(prepared.item.contentText).toBe("old text");
        expect(prepared.draft.blocks[0]?.type).toBe("paragraph");
        expect(prepared.item.contentSource).toBeUndefined();
    });
});

describe("content ingest persistence result", () => {
    it("returns story/entry identifiers on create and revise, preserves them on idempotent replay, and keeps unchanged duplicates empty", async () => {
        await withRepository("content-ingest-identifiers", async (repository, prisma) => {
            const source = await createFixtureSource(repository, {
                name: "Ingest identifiers fixture",
                config: {},
            });
            const now = new Date();
            const createWorkflowRun = (id: string) => prisma.workflowRun.create({
                data: {
                    id,
                    stateJson: "{}",
                    status: "running",
                    sourceInstanceId: source.id,
                    planId: source.planId,
                    definitionKey: "cosmos.ingest",
                    definitionVersion: "1",
                    manifestHash: "builtin:cosmos.ingest@1",
                    createdAt: now,
                    updatedAt: now,
                },
            });
            const run1 = await createWorkflowRun("content-ingest-run-1");
            const run2 = await createWorkflowRun("content-ingest-run-2");
            const run3 = await createWorkflowRun("content-ingest-run-3");
            const baseItem: NormalizedIngestItem = {
                ...item(),
                externalId: "ingest-ident-1",
                summary: "initial summary",
                contentText: "initial body",
                sourceLocator: { provider: "fixture", item: "ingest-ident-1" },
            };

            const created = await repository.core.services.ingestOrchestrator.persistIngestItemInternal({
                sourceId: source.id,
                workflowRunId: run1.id,
                ingestCommandId: "cmd-create-1",
                item: baseItem,
            });
            expect(created.createdEntry).toBe(true);
            expect(created.revisedEntry).toBe(false);
            expect(created.duplicateObservation).toBe(false);
            expect(created.storyId).toBeTruthy();
            expect(created.entryId).toBeTruthy();
            expect(created.entryRevisionId).toBeTruthy();

            const storedObs = await prisma.observation.findUniqueOrThrow({
                where: { ingestCommandId: "cmd-create-1" },
            });
            expect(JSON.parse(storedObs.ingestResultJson ?? "null")).toEqual(created);

            const replayed = await repository.core.services.ingestOrchestrator.persistIngestItemInternal({
                sourceId: source.id,
                workflowRunId: run1.id,
                ingestCommandId: "cmd-create-1",
                item: baseItem,
            });
            expect(replayed).toEqual(created);

            const unchanged = await repository.core.services.ingestOrchestrator.persistIngestItemInternal({
                sourceId: source.id,
                workflowRunId: run2.id,
                ingestCommandId: "cmd-unchanged-1",
                item: baseItem,
            });
            expect(unchanged).toEqual({
                createdEntry: false,
                revisedEntry: false,
                duplicateObservation: true,
            });

            const revised = await repository.core.services.ingestOrchestrator.persistIngestItemInternal({
                sourceId: source.id,
                workflowRunId: run3.id,
                ingestCommandId: "cmd-revise-1",
                item: {
                    ...baseItem,
                    contentText: "revised body",
                    rawPayload: "evidence-v2",
                },
            });
            expect(revised.createdEntry).toBe(false);
            expect(revised.revisedEntry).toBe(true);
            expect(revised.duplicateObservation).toBe(false);
            expect(revised.storyId).toBe(created.storyId);
            expect(revised.entryId).toBe(created.entryId);
            expect(revised.entryRevisionId).toBeTruthy();
            expect(revised.entryRevisionId).not.toBe(created.entryRevisionId);

            const replayedRevise = await repository.core.services.ingestOrchestrator.persistIngestItemInternal({
                sourceId: source.id,
                workflowRunId: run3.id,
                ingestCommandId: "cmd-revise-1",
                item: {
                    ...baseItem,
                    contentText: "revised body",
                    rawPayload: "evidence-v2",
                },
            });
            expect(replayedRevise).toEqual(revised);
        });
    });
});
