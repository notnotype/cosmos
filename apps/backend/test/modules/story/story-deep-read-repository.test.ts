import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { PrismaCosmosRepository } from "../../../src/composition/index.js";
import { createWorkflowEnvelopeInTransaction } from "../../../src/modules/workflow/adapters/workflow-host-store/envelope-store.js";
import { createDeepReadTestHarness, enqueue, fence, projection, publish } from "./story-deep-read-repository.fixtures.js";
const harness = createDeepReadTestHarness("task43-s1b-");
beforeAll(() => harness.setup());
afterAll(() => harness.teardown());
const database = harness.database.bind(harness);

it("distinguishes a missing Story from an existing Story without an Artifact", async () => {
    await database(async (repo, prisma) => {
        await expect(repo.getStoryDeepReadArtifact("missing-story")).rejects.toMatchObject({ code: "not_found", retryable: false });
        expect(await repo.getStoryDeepReadArtifact("story")).toBeNull();
        expect(await prisma.artifact.count()).toBe(0);
    });
});

it("looks up a request with its original Run and never repairs its slot", async () => {
    await database(async (repo, prisma) => {
        expect(await repo.findStoryDeepReadRequest("missing-request")).toBeNull();
        const input = enqueue("request-read");
        const created = await repo.enqueueStoryDeepRead(input);
        await prisma.workflowRun.update({ where: { id: input.runId }, data: { status: "failed" } });
        const beforeArtifact = await prisma.artifact.findMany();
        const beforeRequests = await prisma.deepReadRequest.findMany();
        const beforeEvents = await prisma.domainEvent.findMany();
        const result = await repo.findStoryDeepReadRequest("request-read");
        expect(result).toEqual({ storyId: input.storyId, requestHash: input.requestHash,
            run: { ...created.run, status: "failed", updatedAt: expect.any(String) } });
        expect(await prisma.artifact.findMany()).toEqual(beforeArtifact);
        expect(await prisma.deepReadRequest.findMany()).toEqual(beforeRequests);
        expect(await prisma.domainEvent.findMany()).toEqual(beforeEvents);
    });
});

it("rejects a recorded request with corrupt JSON or a missing Run instead of treating it as new", async () => {
    await database(async (repo, prisma) => {
        const input = enqueue("broken-request");
        await repo.enqueueStoryDeepRead(input);
        await prisma.workflowRun.update({ where: { id: input.runId }, data: { inputSnapshotJson: "invalid JSON" } });
        await expect(repo.findStoryDeepReadRequest("broken-request")).rejects.toMatchObject({ code: "malformed_payload", retryable: false });
        // Restrict blocks a missing Run in normal operation; simulate a damaged legacy reference.
        await prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
        await prisma.$executeRawUnsafe('DELETE FROM "WorkflowRun" WHERE "id" = ?', input.runId);
        await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");
        await expect(repo.findStoryDeepReadRequest("broken-request")).rejects.toMatchObject({ code: "conflict", retryable: false });
        expect(await prisma.deepReadRequest.count()).toBe(1);
    });
});

it("atomically creates envelope, queued event, artifact slot and receipt, and restores the original Run", async () => {
    await database(async (repo, prisma) => {
        expect(await repo.getStoryDeepReadArtifact("story")).toBeNull();
        const input = enqueue();
        const created = await repo.enqueueStoryDeepRead(input);
        expect(created.reused).toBe(false);
        expect(await prisma.artifact.findUnique({ where: { id: created.artifactId } })).toMatchObject({ activeRunId: input.runId });
        expect(await prisma.deepReadRequest.findUnique({ where: { workflowRunId: input.runId } })).toMatchObject({ requestHash: input.requestHash });
        expect(await prisma.domainEvent.count({ where: { type: "run.queued.v1" } })).toBe(1);
        expect(await repo.getStoryDeepReadArtifact("story")).toMatchObject({ revisions: [], current: null,
            generation: { runId: input.runId, modelId: "frozen-model", status: "queued" } });
        const replay = await repo.enqueueStoryDeepRead({ ...input, runId: "unused", inputSnapshot: null });
        expect(replay).toEqual({ ...created, reused: true });
        await expect(repo.enqueueStoryDeepRead({ ...input, requestHash: "f".repeat(64) })).rejects.toMatchObject({ code: "conflict" });
        await expect(repo.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "conflict" });
        expect(await prisma.workflowRun.count()).toBe(1);
        expect(await prisma.deepReadRequest.count()).toBe(1);
    });
});

it("rejects global cross-definition keys, cross-Story replays and missing/shell Stories", async () => {
    await database(async (repo, prisma) => {
        const input = enqueue("global");
        await prisma.$transaction((tx) => createWorkflowEnvelopeInTransaction(tx, { ...input, definition: { ...input.definition, key: "cosmos.ingest" } }));
        await expect(repo.enqueueStoryDeepRead(input)).rejects.toMatchObject({ code: "conflict" });
        expect(await prisma.artifact.count()).toBe(0);
        const own = enqueue("own");
        await repo.enqueueStoryDeepRead(own);
        await expect(repo.enqueueStoryDeepRead({ ...enqueue("own", "other"), requestHash: own.requestHash })).rejects.toMatchObject({ code: "conflict" });
        await expect(repo.enqueueStoryDeepRead(enqueue("missing", "missing"))).rejects.toMatchObject({ code: "not_found" });
        await prisma.storyReplacement.create({ data: { storyId: "other", successorStoryId: "story" } });
        await expect(repo.enqueueStoryDeepRead(enqueue("shell", "other"))).rejects.toMatchObject({ code: "invalid_configuration" });
        expect(await prisma.deepReadRequest.count()).toBe(1);
    });
});

it.each(["completed", "failed", "cancelled"])("self-heals a %s slot and preserves permanent replay", async (status) => {
    await database(async (repo, prisma) => {
        const input = enqueue();
        await repo.enqueueStoryDeepRead(input);
        await prisma.workflowRun.update({ where: { id: input.runId }, data: { status } });
        expect((await repo.getStoryDeepReadArtifact("story"))?.generation).toBeNull();
        const next = await repo.enqueueStoryDeepRead(enqueue());
        expect(next.reused).toBe(false);
        expect((await repo.enqueueStoryDeepRead(input)).run.runId).toBe(input.runId);
        expect(await prisma.artifact.findUnique({ where: { id: next.artifactId } })).toMatchObject({ activeRunId: next.run.runId });
        expect(await prisma.workflowRun.count()).toBe(2);
    });
});

it.each(["storyId", "resolvedModelId", "storyRevisionId", "entryId", "entryRevisionId", "blockId", "representationVersion", "emptyModel"])("rejects invalid frozen identity %s before any writes", async (field) => {
    await database(async (repo, prisma) => {
        const input = enqueue();
        const tooLong = "x".repeat(201);
        if (field === "storyId") input.storyId = tooLong;
        const sources = projection.sources.map((source) => ({ ...source,
            entryId: field === "entryId" ? tooLong : source.entryId,
            entryRevisionId: field === "entryRevisionId" ? tooLong : source.entryRevisionId,
            blockIds: field === "blockId" ? [tooLong] : source.blockIds,
            representationVersion: field === "representationVersion" ? 0 : source.representationVersion,
        }));
        input.inputSnapshot = { kind: "story-deep-read", storyId: input.storyId,
            resolvedModelId: field === "resolvedModelId" ? tooLong : field === "emptyModel" ? "   " : "model",
            input: { ...projection, sources, storyRevisionId: field === "storyRevisionId" ? tooLong : projection.storyRevisionId },
            messages: [{ role: "user", content: "fixture" }], budget: { maxDurationMs: 60_000, maxToolCalls: 0, maxOutputTokens: 6000 } };
        await expect(repo.enqueueStoryDeepRead(input)).rejects.toMatchObject({ code: "invalid_configuration", retryable: false });
        expect(await prisma.workflowRun.count()).toBe(0);
        expect(await prisma.artifact.count()).toBe(0);
        expect(await prisma.deepReadRequest.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(0);
    });
});

it("self-heals a missing Run slot without using activeStartedAt as a timeout", async () => {
    await database(async (repo, prisma) => {
        const original = await repo.enqueueStoryDeepRead(enqueue());
        await prisma.artifact.update({ where: { id: original.artifactId }, data: { activeStartedAt: new Date(0) } });
        await expect(repo.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "conflict" });
        // Restrict prevents ordinary dangling slots; inject one only to exercise recovery from legacy/corrupt data.
        await prisma.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
        await prisma.artifact.update({ where: { id: original.artifactId }, data: { activeRunId: "missing-run" } });
        await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");
        const recovered = await repo.enqueueStoryDeepRead(enqueue());
        expect(await prisma.artifact.findUnique({ where: { id: original.artifactId } })).toMatchObject({ activeRunId: recovered.run.runId });
    });
});

it.each([true, false])("serializes concurrent enqueues with sameKey=%s using two real clients", async (sameKey) => {
    await database(async (repo, prisma, second) => {
        const first = enqueue("race-a");
        const other = { ...enqueue(sameKey ? "race-a" : "race-b") };
        const results = await Promise.allSettled([repo.enqueueStoryDeepRead(first), second.enqueueStoryDeepRead(other)]);
        const fulfilled = results.filter((result) => result.status === "fulfilled");
        expect(fulfilled).toHaveLength(sameKey ? 2 : 1);
        if (sameKey) {
            expect(fulfilled.map((result) => result.value.run.runId)[0]).toBe(fulfilled.map((result) => result.value.run.runId)[1]);
            expect(fulfilled.filter((result) => !result.value.reused)).toHaveLength(1);
        } else {
            expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "conflict" } });
        }
        expect(await prisma.workflowRun.count()).toBe(1);
        expect(await prisma.deepReadRequest.count()).toBe(1);
        expect(await prisma.domainEvent.count()).toBe(1);
    });
});

it("re-reads the durable P2002 winner outside the rolled-back transaction", async () => {
    await database(async (repo, prisma) => {
        const input = enqueue();
        const winner = await repo.enqueueStoryDeepRead(input);
        vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "test" }));
        expect(await repo.enqueueStoryDeepRead({ ...input, runId: "loser" })).toEqual({ ...winner, reused: true });
        expect(await prisma.workflowRun.count()).toBe(1);
    });
});

it("does not retry a non-Artifact P2002 without a durable winner", async () => {
    await database(async (repo, prisma) => {
        let attempts = 0;
        const instrumented = new Proxy(prisma, { get(target, property) {
            if (property === "$transaction") return <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => target.$transaction(async (tx) => {
                attempts++;
                await callback(tx);
                throw new Prisma.PrismaClientKnownRequestError("unique fixture", {
                    code: "P2002", clientVersion: "test", meta: { modelName: "WorkflowRun", target: ["id"] },
                });
            });
            return Reflect.get(target, property, target);
        } });
        const subject = new PrismaCosmosRepository({ prisma: instrumented, dataRoot: repo.roots.dataRoot });
        await expect(subject.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "conflict", retryable: false });
        expect(attempts).toBe(1);
        expect(await prisma.workflowRun.count()).toBe(0);
        expect(await prisma.artifact.count()).toBe(0);
        expect(await prisma.deepReadRequest.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(0);
    });
});

it("retries a confirmed Artifact story/kind P2002 at its creation boundary", async () => {
    await database(async (repo, prisma) => {
        let attempts = 0;
        const instrumented = new Proxy(prisma, { get(target, property) {
            if (property === "$transaction") return <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => target.$transaction(async (tx) => {
                if (++attempts === 1) vi.spyOn(tx.artifact, "upsert").mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("unique fixture", {
                    code: "P2002", clientVersion: "test", meta: { modelName: "Artifact", target: ["storyId", "kind"] },
                }));
                return callback(tx);
            });
            return Reflect.get(target, property, target);
        } });
        const subject = new PrismaCosmosRepository({ prisma: instrumented, dataRoot: repo.roots.dataRoot });
        expect((await subject.enqueueStoryDeepRead(enqueue())).reused).toBe(false);
        expect(attempts).toBe(2);
        expect(await prisma.workflowRun.count()).toBe(1);
        expect(await prisma.artifact.count()).toBe(1);
        expect(await prisma.deepReadRequest.count()).toBe(1);
        expect(await prisma.domainEvent.count()).toBe(1);
    });
});

it.each(["P2034", "SQLITE_BUSY"])("bounds %s transaction failures at three attempts", async (code) => {
    await database(async (repo, prisma) => {
        const fault = code === "P2034" ? new Prisma.PrismaClientKnownRequestError("conflict", { code, clientVersion: "test" }) : new Error("SQLITE_BUSY: fixture");
        let attempts = 0;
        const instrumented = new Proxy(prisma, { get(target, property) {
            if (property === "$transaction") return <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => {
                if (++attempts <= 3) return Promise.reject(fault);
                return target.$transaction(callback);
            };
            return Reflect.get(target, property, target);
        } });
        const subject = new PrismaCosmosRepository({ prisma: instrumented, dataRoot: repo.roots.dataRoot });
        await expect(subject.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "dependency_unavailable", retryable: true });
        expect(attempts).toBe(3);
        expect(await prisma.workflowRun.count()).toBe(0);
        expect(await prisma.artifact.count()).toBe(0);
        expect(await prisma.deepReadRequest.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(0);
    });
});

it("does not retry a permanent ledger rejection and rolls back the envelope", async () => {
    await database(async (repo, prisma) => {
        await prisma.$executeRawUnsafe('CREATE TRIGGER reject_receipt BEFORE INSERT ON "DeepReadRequest" BEGIN SELECT RAISE(ABORT, \'fixture rejection\'); END');
        let attempts = 0;
        const instrumented = new Proxy(prisma, { get(target, property) {
            if (property === "$transaction") return <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => {
                attempts++;
                return target.$transaction(callback);
            };
            return Reflect.get(target, property, target);
        } });
        const subject = new PrismaCosmosRepository({ prisma: instrumented, dataRoot: repo.roots.dataRoot });
        await expect(subject.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ retryable: false });
        expect(attempts).toBe(1);
        expect(await prisma.workflowRun.count()).toBe(0);
        expect(await prisma.artifact.count()).toBe(0);
        expect(await prisma.deepReadRequest.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(0);
    });
});

it("rolls back the new envelope when claiming the slot loses CAS", async () => {
    await database(async (repo, prisma) => {
        await prisma.$executeRawUnsafe('CREATE TRIGGER ignore_claim BEFORE UPDATE ON "Artifact" WHEN NEW.activeRunId IS NOT NULL BEGIN SELECT RAISE(IGNORE); END');
        await expect(repo.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "dependency_unavailable", retryable: true });
        expect(await prisma.workflowRun.count()).toBe(0);
        expect(await prisma.artifact.count()).toBe(0);
        expect(await prisma.deepReadRequest.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(0);
    });
});

it("rolls back a publication when clearing the slot loses CAS", async () => {
    await database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue());
        const input = publish(await fence(prisma, created.run.runId));
        await prisma.$executeRawUnsafe('CREATE TRIGGER ignore_release BEFORE UPDATE ON "Artifact" WHEN NEW.activeRunId IS NULL BEGIN SELECT RAISE(IGNORE); END');
        await expect(repo.publishStoryDeepReadRevision(input)).rejects.toMatchObject({ code: "conflict" });
        expect(await prisma.artifactRevision.count()).toBe(0);
        expect(await prisma.domainEvent.count({ where: { type: "artifact.revision_published.v1" } })).toBe(0);
        expect(await prisma.artifact.findUnique({ where: { id: created.artifactId } })).toMatchObject({ activeRunId: created.run.runId });
    });
});

it("rejects a colliding Run id as a business conflict and rolls back its new Artifact", async () => {
    await database(async (repo, prisma) => {
        const input = enqueue();
        await repo.enqueueStoryDeepRead(input);
        await expect(repo.enqueueStoryDeepRead({ ...enqueue("different", "other"), runId: input.runId })).rejects.toMatchObject({ code: "conflict", retryable: false });
        expect(await prisma.workflowRun.count()).toBe(1);
        expect(await prisma.artifact.count()).toBe(1);
    });
});

it("atomically cancels an active generation, releases activeRunId for immediate re-enqueue, and keeps cancel idempotent", async () => {
    await database(async (repo, prisma) => {
        const first = await repo.enqueueStoryDeepRead(enqueue());
        const cancelled = await repo.cancelStoryDeepReadGeneration("story", first.run.runId);
        expect(cancelled).toMatchObject({ runId: first.run.runId, status: "cancelled" });
        expect(await prisma.artifact.findUnique({ where: { id: first.artifactId } })).toMatchObject({
            activeRunId: null, activeStartedAt: null,
        });
        expect(await prisma.domainEvent.count({ where: { workflowRunId: first.run.runId, type: "run.cancelled.v1" } })).toBe(1);

        const second = await repo.enqueueStoryDeepRead(enqueue());
        expect(second.reused).toBe(false);
        expect(await prisma.artifact.findUnique({ where: { id: first.artifactId } })).toMatchObject({
            activeRunId: second.run.runId,
        });

        // Repeated cancel on the first run is idempotent and does not disturb the new active slot.
        expect(await repo.cancelStoryDeepReadGeneration("story", first.run.runId)).toMatchObject({
            runId: first.run.runId, status: "cancelled",
        });
        expect(await prisma.artifact.findUnique({ where: { id: first.artifactId } })).toMatchObject({
            activeRunId: second.run.runId,
        });

        await expect(repo.cancelStoryDeepReadGeneration("other", first.run.runId)).rejects.toMatchObject({ code: "not_found" });
        await expect(repo.cancelStoryDeepReadGeneration("story", "missing-run")).rejects.toMatchObject({ code: "not_found" });

        // Cancelling a published run is rejected as conflict even if status was not completed yet.
        await repo.publishStoryDeepReadRevision(publish(await fence(prisma, second.run.runId)));
        await expect(repo.cancelStoryDeepReadGeneration("story", second.run.runId)).rejects.toMatchObject({ code: "conflict" });

        // Cancelling a failed run is rejected as conflict.
        const third = await repo.enqueueStoryDeepRead(enqueue());
        await prisma.workflowRun.update({ where: { id: third.run.runId }, data: { status: "failed" } });
        await expect(repo.cancelStoryDeepReadGeneration("story", third.run.runId)).rejects.toMatchObject({ code: "conflict" });
    });
});

it("lists deep-read artifacts ordered descending by updatedAt without sections or input", async () => {
    await database(async (repo, prisma) => {
        expect(await repo.listStoryDeepReadArtifacts(20)).toEqual({ items: [] });
        await prisma.storyRevision.createMany({
            data: [
                { id: "rev-story", storyId: "story", title: "First Story Title" },
                { id: "rev-other", storyId: "other", title: "Second Story Title" },
            ],
        });
        await prisma.story.update({ where: { id: "story" }, data: { currentRevisionId: "rev-story" } });
        await prisma.story.update({ where: { id: "other" }, data: { currentRevisionId: "rev-other" } });

        const first = await repo.enqueueStoryDeepRead(enqueue());
        await repo.publishStoryDeepReadRevision(publish(await fence(prisma, first.run.runId), "Published Report"));
        await prisma.artifact.update({ where: { id: first.artifactId }, data: { updatedAt: new Date("2026-11-01T00:00:00.000Z") } });

        const second = await repo.enqueueStoryDeepRead(enqueue(undefined, "other"));
        await prisma.artifact.update({ where: { id: second.artifactId }, data: { updatedAt: new Date("2026-11-02T00:00:00.000Z") } });

        const list = await repo.listStoryDeepReadArtifacts(10);
        expect(list.items).toHaveLength(2);
        expect(list.items[0]).toMatchObject({
            artifactId: second.artifactId,
            storyId: "other",
            storyTitle: "Second Story Title",
            kind: "story-deep-read",
            activeRunId: second.run.runId,
            activeStatus: "queued",
            revisionCount: 0,
            latest: null,
        });
        expect(list.items[1]).toMatchObject({
            artifactId: first.artifactId,
            storyId: "story",
            storyTitle: "First Story Title",
            kind: "story-deep-read",
            activeRunId: null,
            activeStatus: null,
            revisionCount: 1,
            latest: {
                artifactId: first.artifactId,
                storyId: "story",
                workflowRunId: first.run.runId,
                revision: 1,
                headline: "Published Report",
                sourceStatus: "unavailable",
            },
        });
        expect(list.items[1]?.latest).not.toHaveProperty("sections");
        expect(list.items[1]?.latest).not.toHaveProperty("input");
        expect(JSON.stringify(list)).not.toContain("private-source-body-once");
    });
});
