import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException, StreamableFile } from "@nestjs/common";
import {
    ContentCommands,
    ContentQuery,
    ContentRebuild,
    EntryNotFoundError,
    EntryRelationConflictError,
} from "@cosmos/backend";
import { ContentController } from "../../../src/modules/content/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);

async function readBytes(stream: NodeJS.ReadableStream): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks);
}

function makeController(opts: {
    content?: Record<string, unknown>;
    contentQuery?: ContentQuery;
    contentCommands?: ContentCommands;
    contentRebuild?: ContentRebuild;
    mediaCleanupControl?: Record<string, unknown>;
    workflowStore?: Record<string, unknown>;
}) {
    return withPipes(new ContentController(
        (opts.content ?? {}) as never,
        opts.contentQuery,
        opts.contentCommands,
        opts.contentRebuild,
        opts.mediaCleanupControl as never,
        opts.workflowStore as never,
    ));
}

describe("ContentController local media endpoint", () => {
    it("streams a stored asset with mime type and exact bytes, and 404s unknown assets", async () => {
        const readAsset = vi.fn(async () => ({ content: pngBytes, mimeType: "image/png" }));
        const file = await makeController({ content: { readAsset } }).asset("asset-1");
        expect(readAsset).toHaveBeenCalledWith("asset-1");
        expect(file).toBeInstanceOf(StreamableFile);
        expect(file.getHeaders().type).toBe("image/png");
        expect((await readBytes(file.getStream())).equals(Buffer.from(pngBytes))).toBe(true);

        await expect(makeController({ content: { readAsset: vi.fn(async () => null) } }).asset("missing"))
            .rejects.toBeInstanceOf(NotFoundException);
    });
});

describe("ContentController entry relations", () => {
    const entryDetailFixture = (entryId: string, counterpartId: string) => ({
        id: entryId, sourceId: "source-a", sourceName: "Source A", sourceKind: "rss",
        currentRevisionId: "er-a-1", metrics: null, revisions: [], observations: [], relatedStories: [],
        relations: [{
            entryId: counterpartId, relationType: "syndicated_from", direction: "outgoing",
            title: counterpartId, sourceId: "source-b", sourceName: "Source B",
            producer: "human", producerVersion: null, confidence: 1, evidence: null, actor: "user", reason: null,
        }],
    });

    it("links, unlinks and maps 409/404/400 errors", async () => {
        const linkEntryRelation = vi.fn().mockResolvedValue(entryDetailFixture("entry-b", "entry-a"));
        const linked = await makeController({ content: { linkEntryRelation } }).linkEntryRelation({
            fromEntryId: "entry-b", toEntryId: "entry-a", relationType: "syndicated_from",
            evidence: "原文链接一致", actor: "user", reason: "门户转载官网",
        } as never);
        expect(linked?.relations[0]).toMatchObject({ entryId: "entry-a", relationType: "syndicated_from", direction: "outgoing" });

        await expect(makeController({
            content: { linkEntryRelation: vi.fn().mockRejectedValue(new EntryRelationConflictError("opposite")) },
        }).linkEntryRelation({ fromEntryId: "entry-a", toEntryId: "entry-b", relationType: "syndicated_from" } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            content: { linkEntryRelation: vi.fn().mockRejectedValue(new EntryNotFoundError("entry-missing")) },
        }).linkEntryRelation({ fromEntryId: "entry-a", toEntryId: "entry-missing", relationType: "duplicate_of" } as never))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({}).linkEntryRelation({
            fromEntryId: "entry-a", toEntryId: "entry-b", relationType: "same_event",
        } as never)).rejects.toBeInstanceOf(BadRequestException);

        const unlinkEntryRelation = vi.fn().mockResolvedValue(entryDetailFixture("entry-a", "entry-b"));
        await expect(makeController({ content: { unlinkEntryRelation } }).unlinkEntryRelation({
            fromEntryId: "entry-b", toEntryId: "entry-a", actor: "user",
        } as never)).resolves.toMatchObject({ id: "entry-a" });
        await expect(makeController({
            content: { unlinkEntryRelation: vi.fn().mockRejectedValue(new EntryRelationConflictError("self")) },
        }).unlinkEntryRelation({ fromEntryId: "entry-a", toEntryId: "entry-a" } as never)).rejects.toBeInstanceOf(ConflictException);
    });
});

describe("ContentController structured content, rebuild, selection and media cleanup", () => {
    it("sanitizes legacy text, validates versions and handles rebuild/selection authority", async () => {
        const readContentSource = vi.fn(async () => ({
            entryId: "entry-1", entryRevisionId: "revision-1", currentRepresentationId: null,
            contentText: "<p>Readable</p><script>danger()</script>", representation: null, evidenceStatus: "available" as const,
        }));
        const queryCtrl = makeController({ contentQuery: new ContentQuery({ readContentSource }) });
        const result = await queryCtrl.revisionContent("revision-1");
        expect(result.readingMode).toBe("legacy-text");
        expect(result.contentText).toBe("Readable");
        expect(result).not.toHaveProperty("rawPayload");

        const missingVer = await queryCtrl.revisionContent("revision-1", { representationVersion: "4" });
        expect(readContentSource).toHaveBeenCalledWith({ entryRevisionId: "revision-1", representationVersion: 4 });
        expect(missingVer.readingMode).toBe("unavailable");

        for (const query of [{ representationVersion: "0" }, { representationVersion: "1.5" }, { representationVersion: "9007199254740992" }, { allowedProfiles: ["media-bytes"] }]) {
            await expect(queryCtrl.revisionContent("revision-1", query)).rejects.toBeInstanceOf(BadRequestException);
        }

        await expect(makeController({ contentQuery: new ContentQuery({ readContentSource: async () => null }) }).revisionContent("missing"))
            .rejects.toBeInstanceOf(NotFoundException);

        const readRebuildSource = vi.fn(async () => ({
            currentRepresentationId: "rep-1", locked: true, source: { format: "plain-text", text: "Retained content" } as unknown,
        }));
        const commitRebuild = vi.fn(async () => ({ representationId: "rep-2", representationVersion: 2, promoted: false }));
        const rebuildCtrl = makeController({ contentRebuild: new ContentRebuild({ readRebuildSource, commitRebuild }) });
        await expect(rebuildCtrl.rebuildRevisionContent("revision-1", { actorId: "agent" } as never)).rejects.toBeInstanceOf(BadRequestException);
        expect(readRebuildSource).not.toHaveBeenCalled();
        await expect(rebuildCtrl.rebuildRevisionContent("revision-1", {} as never)).resolves.toMatchObject({ representationVersion: 2, promoted: false });
        await expect(queryCtrl.rebuildRevisionContent("revision-1", {} as never)).rejects.toMatchObject({ status: 409 });

        const readSelection = vi.fn(async () => ({ entryRevisionId: "revision-1", currentRepresentationId: null, locked: false, target: null }));
        const commitSelection = vi.fn(async () => ({ currentRepresentationId: null, locked: true, changed: true }));
        const selCtrl = makeController({ contentCommands: new ContentCommands({ readSelection, commitSelection }) });
        const cmd = { operation: "lock", expectedCurrentId: null, expectedLocked: false };
        await expect(selCtrl.selectRevisionContent("revision-1", { ...cmd, actorId: "agent" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(selCtrl.selectRevisionContent("revision-1", cmd as never)).resolves.toMatchObject({ locked: true });
    });

    it("handles media cleanup defaults, explicit confirm, unknown field rejection and 404", async () => {
        const enqueue = vi.fn(async () => ({ runId: "run-cleanup", status: "queued", productRun: { status: "queued" } }));
        const ctrl = makeController({
            content: { getMediaCleanupReport: vi.fn().mockResolvedValue(null) },
            mediaCleanupControl: { enqueue },
        });
        const snap = await ctrl.createMediaCleanup({} as never, undefined);
        expect(enqueue).toHaveBeenCalledWith({ sourceId: null, dryRun: true, idempotencyKey: expect.stringContaining("media-cleanup:") });
        expect(snap).toMatchObject({ runId: "run-cleanup", status: "queued", report: null });

        await expect(ctrl.createMediaCleanup({ unexpected: true } as never, undefined)).rejects.toBeInstanceOf(BadRequestException);
        expect(enqueue).toHaveBeenCalledTimes(1);

        const report = {
            dryRun: false, sourceId: "source-1", candidateCount: 2, candidateBytes: 2048,
            cleanedCount: 2, cleanedBytes: 2048, sharedKeyCount: 0, samples: [],
            startedAt: "2026-09-09T00:00:00.000Z", finishedAt: "2026-09-09T00:00:01.000Z",
        };
        const confirmCtrl = makeController({
            content: { getMediaCleanupReport: vi.fn().mockResolvedValue(report) },
            mediaCleanupControl: { enqueue: vi.fn(async () => ({ runId: "run-cleanup", status: "completed", productRun: { status: "completed" } })) },
        });
        await expect(confirmCtrl.createMediaCleanup({ sourceId: "source-1", dryRun: false } as never, "cleanup-key"))
            .resolves.toMatchObject({ runId: "run-cleanup", status: "succeeded", report: { cleanedCount: 2 } });

        await expect(makeController({ workflowStore: { loadWorkflowEnvelope: async () => null } }).mediaCleanup("missing"))
            .rejects.toBeInstanceOf(NotFoundException);
    });
});
