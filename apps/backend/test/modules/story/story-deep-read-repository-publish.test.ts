import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import type { HostActionExecutionFence } from "@cosmos/backend";
import { PrismaCosmosRepository } from "../../../src/composition/index.js";
import { createWorkflowEnvelopeInTransaction } from "../../../src/modules/workflow/adapters/workflow-host-store/envelope-store.js";
import { createDeepReadTestHarness, enqueue, fence, projection, publish, withOmittedSources } from "./story-deep-read-repository.fixtures.js";

const harness = createDeepReadTestHarness("task43-s1b-pub-");
beforeAll(() => harness.setup());
afterAll(() => harness.teardown());

it("publishes N+1 with a host fence, clears the slot, emits once and replays after lease expiry", async () => {
    await harness.database(async (repo, prisma) => {
        const first = await repo.enqueueStoryDeepRead(enqueue());
        const input = publish(await fence(prisma, first.run.runId));
        const one = await repo.publishStoryDeepReadRevision(input);
        expect(one).toMatchObject({ revision: 1, producer: "agent", input: projection, cost: { total: 0 } });
        expect(await prisma.artifact.findUnique({ where: { id: first.artifactId } })).toMatchObject({ activeRunId: null, activeStartedAt: null });
        await prisma.workflowRun.update({ where: { id: first.run.runId }, data: { runLeaseExpiresAt: new Date(0) } });
        expect(await repo.publishStoryDeepReadRevision(input)).toEqual(one);
        await expect(repo.publishStoryDeepReadRevision({ ...input, headline: "Different" })).rejects.toMatchObject({ code: "conflict" });
        const next = await repo.enqueueStoryDeepRead(enqueue());
        const two = await repo.publishStoryDeepReadRevision(publish(await fence(prisma, next.run.runId)));
        expect(two.revision).toBe(2);
        expect(two.contentHash).toBe(one.contentHash);
        expect(await prisma.artifactRevision.count()).toBe(2);
        expect(await prisma.domainEvent.count({ where: { type: "artifact.revision_published.v1" } })).toBe(2);
        const read = await repo.getStoryDeepReadArtifact("story");
        expect(read?.current?.revision).toBe(2);
        expect(read?.revisions.map((revision) => revision.revision)).toEqual([2, 1]);
        expect(read?.revisions[0]).not.toHaveProperty("sections");
        expect(read?.revisions[0]).not.toHaveProperty("input");
        expect(JSON.stringify(read)).not.toContain("private-source-body-once");
        expect(await repo.getStoryDeepReadRevision("story", 1)).toEqual(one);
        expect(await repo.findStoryDeepReadRevisionByRun(first.run.runId)).toEqual(one);
        expect(await repo.findStoryDeepReadRevisionByRun("missing")).toBeNull();
        await expect(repo.getStoryDeepReadRevision("other", 1)).rejects.toMatchObject({ code: "not_found" });
    });
});

it("rejects every stale fence component and a changed slot without writing revisions or events", async () => {
    await harness.database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue());
        const good = await fence(prisma, created.run.runId);
        const variants: HostActionExecutionFence[] = [
            { ...good, runLeaseToken: "old" }, { ...good, jobLeaseToken: "old" }, { ...good, kernelRevision: 1 },
            { ...good, attempt: 2 }, { ...good, workflowRunId: "other" }, { ...good, activity: { ...good.activity, fingerprint: "old" } },
        ];
        for (const bad of variants) await expect(repo.publishStoryDeepReadRevision({ ...publish(good), fence: bad })).rejects.toMatchObject({ code: "conflict" });
        await prisma.job.update({ where: { id: good.jobId }, data: { leaseExpiresAt: new Date(0) } });
        await expect(repo.publishStoryDeepReadRevision(publish(good))).rejects.toMatchObject({ code: "conflict" });
        await prisma.artifact.update({ where: { id: created.artifactId }, data: { activeRunId: null } });
        await expect(repo.publishStoryDeepReadRevision(publish(good))).rejects.toMatchObject({ code: "conflict" });
        expect(await prisma.artifactRevision.count()).toBe(0);
        expect(await prisma.domainEvent.count({ where: { type: "artifact.revision_published.v1" } })).toBe(0);
    });
});

it.each(["P2034", "SQLITE_LOCKED", "P1001", "P1017", "validation", "unknown"])("classifies a %s storage failure inside fence validation", async (code) => {
    await harness.database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue());
        const input = publish(await fence(prisma, created.run.runId));
        const fault = code === "SQLITE_LOCKED" ? new Error("SQLITE_LOCKED: fixture")
            : code === "validation" ? new Prisma.PrismaClientValidationError("private validation detail", { clientVersion: "test" })
            : code === "unknown" ? new Error("private storage detail")
            : new Prisma.PrismaClientKnownRequestError("private storage detail", { code, clientVersion: "test" });
        let attempts = 0;
        // Keep the real transaction and its earlier reads; only the fence SELECT fails.
        const instrumented = new Proxy(prisma, { get(target, property) {
            if (property === "$transaction") return <T>(callback: (tx: Prisma.TransactionClient) => Promise<T>) => target.$transaction(async (tx) => {
                attempts++;
                vi.spyOn(tx.workflowRun, "findFirst").mockRejectedValueOnce(fault);
                return callback(tx);
            });
            return Reflect.get(target, property, target);
        } });
        const publisher = new PrismaCosmosRepository({ prisma: instrumented, dataRoot: repo.roots.dataRoot });
        const retryable = ["P2034", "SQLITE_LOCKED", "P1001", "P1017"].includes(code);
        await expect(publisher.publishStoryDeepReadRevision(input)).rejects.toMatchObject({
            code: code === "validation" ? "invalid_configuration" : "dependency_unavailable", retryable,
        });
        expect(attempts).toBe(retryable ? 3 : 1);
        expect(await prisma.artifactRevision.count()).toBe(0);
        expect(await prisma.domainEvent.count({ where: { type: "artifact.revision_published.v1" } })).toBe(0);
        expect(await prisma.artifact.findUnique({ where: { id: created.artifactId } })).toMatchObject({ activeRunId: created.run.runId });
    });
});

it("allows publication after merge while rejecting new generation and preserving old-key replay", async () => {
    await harness.database(async (repo, prisma) => {
        const request = enqueue();
        const created = await repo.enqueueStoryDeepRead(request);
        const input = publish(await fence(prisma, created.run.runId));
        await prisma.storyReplacement.create({ data: { storyId: "story", successorStoryId: "other" } });
        expect(await repo.publishStoryDeepReadRevision(input)).toMatchObject({ storyId: "story" });
        expect((await repo.enqueueStoryDeepRead(request)).reused).toBe(true);
        await expect(repo.enqueueStoryDeepRead(enqueue())).rejects.toMatchObject({ code: "invalid_configuration" });
        expect(await repo.getStoryDeepReadArtifact("other")).toBeNull();
    });
});

it("validates sections and frozen evidence, and rolls back revision plus slot when its event fails", async () => {
    await harness.database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue());
        const input = publish(await fence(prisma, created.run.runId));
        const invalidSections = [{ id: "s1", heading: "Bad", kind: "fact", blocks: [], evidence: [{ entryId: "outside", entryRevisionId: "entry-revision", representationVersion: 1 }] }];
        await expect(repo.publishStoryDeepReadRevision({ ...input, sections: invalidSections })).rejects.toMatchObject({ code: "malformed_payload" });
        await expect(repo.publishStoryDeepReadRevision({ ...input, sections: [{ type: "image" }] })).rejects.toMatchObject({ code: "malformed_payload" });
        const oversized = [{ id: "s1", heading: "Huge", kind: "opinion", evidence: [], blocks: Array.from({ length: 4 }, (_, index) => ({ id: `s1-b${index + 1}`, type: "code", data: { text: "x".repeat(60_000) } })) }];
        await expect(repo.publishStoryDeepReadRevision({ ...input, sections: oversized })).rejects.toMatchObject({ code: "malformed_payload" });
        await prisma.$executeRawUnsafe('CREATE TRIGGER reject_publication BEFORE INSERT ON "DomainEvent" WHEN NEW.type = \'artifact.revision_published.v1\' BEGIN SELECT RAISE(ABORT, \'fixture rejection\'); END');
        await expect(repo.publishStoryDeepReadRevision(input)).rejects.toMatchObject({ retryable: false });
        expect(await prisma.artifactRevision.count()).toBe(0);
        expect(await prisma.artifact.findUnique({ where: { id: created.artifactId } })).toMatchObject({ activeRunId: created.run.runId });
    });
});

it("returns at most 50 summaries, maximum current and directly readable older versions; rejects corrupt stored JSON", async () => {
    await harness.database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue());
        await repo.publishStoryDeepReadRevision(publish(await fence(prisma, created.run.runId)));
        const original = await prisma.artifactRevision.findUniqueOrThrow({ where: { workflowRunId: created.run.runId } });
        for (let revision = 2; revision <= 52; revision++) {
            const runId = `historical-${revision}`;
            await prisma.$transaction((tx) => createWorkflowEnvelopeInTransaction(tx, { ...enqueue(), runId }));
            const { id: _id, ...copy } = original;
            await prisma.artifactRevision.create({ data: { ...copy, revision, workflowRunId: runId } });
        }
        const read = await repo.getStoryDeepReadArtifact("story");
        expect(read?.revisions).toHaveLength(50);
        expect(read?.revisions[0]?.revision).toBe(52);
        expect(read?.revisions[49]?.revision).toBe(3);
        expect(read?.current?.revision).toBe(52);
        expect((await repo.getStoryDeepReadRevision("story", 1)).revision).toBe(1);
        await prisma.artifactRevision.update({ where: { id: original.id }, data: { inputJson: '{"prompt":"private"}' } });
        await expect(repo.getStoryDeepReadRevision("story", 1)).rejects.toMatchObject({ code: "malformed_payload" });
    });
});

it.each([
    { entryId: "omitted-null", entryRevisionId: "missing-null", representationVersion: 1 },
    { entryId: "omitted-version", entryRevisionId: "missing-version", representationVersion: 3 },
])("rejects evidence for omitted source $entryId without changing the slot", async (evidence) => {
    await harness.database(async (repo, prisma) => {
        const created = await repo.enqueueStoryDeepRead(enqueue(undefined, undefined, withOmittedSources()));
        const input = publish(await fence(prisma, created.run.runId));
        const before = await prisma.artifact.findUniqueOrThrow({ where: { id: created.artifactId } });
        for (const reference of [evidence, { ...evidence, blockId: "b1" }]) {
            await expect(repo.publishStoryDeepReadRevision({ ...input, sections: [{
                id: "s1", heading: "Omitted source", kind: "fact", blocks: [], evidence: [reference],
            }] })).rejects.toMatchObject({ code: "malformed_payload", retryable: false });
        }
        expect(await prisma.artifactRevision.count()).toBe(0);
        expect(await prisma.artifact.findUniqueOrThrow({ where: { id: created.artifactId } })).toEqual(before);
        expect(await prisma.domainEvent.count({ where: { type: "artifact.revision_published.v1" } })).toBe(0);
    });
});

it("computes current/superseded/unavailable from exact included sources without rewriting publication", async () => {
    await harness.database(async (repo, prisma) => {
        const source = await prisma.sourceInstance.create({ data: { name: "Fixture", kind: "rss", sourceDefinitionRef: "rss@1", operationId: "fetch", configJson: "{}" } });
        await prisma.entry.create({ data: { id: "entry", sourceInstanceId: source.id, canonicalExternalId: "entry", storyId: "story" } });
        const observation = await prisma.observation.create({ data: { sourceInstanceId: source.id, externalKey: "entry", sourceLocatorJson: "{}" } });
        await prisma.entryRevision.create({ data: { id: "entry-revision", entryId: "entry", revision: 1, title: "Source", contentText: "source", contentFingerprint: "hash", evidenceObservationId: observation.id } });
        await prisma.contentRepresentation.create({ data: { id: "representation", entryRevisionId: "entry-revision", representationVersion: 1,
            parserVersion: "fixture", status: "complete", blocksJson: "[]", contentText: "source", qualitySignalsJson: "{}" } });
        await prisma.entry.update({ where: { id: "entry" }, data: { currentRevisionId: "entry-revision" } });
        await prisma.entryRevision.update({ where: { id: "entry-revision" }, data: { currentRepresentationId: "representation" } });
        const frozen = withOmittedSources();
        const created = await repo.enqueueStoryDeepRead(enqueue(undefined, undefined, frozen));
        const published = await repo.publishStoryDeepReadRevision(publish(await fence(prisma, created.run.runId)));
        expect(published.sourceStatus).toBe("current");
        expect(published.input).toEqual(frozen);
        expect((await repo.getStoryDeepReadArtifact("story"))?.current?.input).toEqual(frozen);
        expect((await repo.getStoryDeepReadRevision("story", 1)).input).toEqual(frozen);
        expect((await repo.findStoryDeepReadRevisionByRun(created.run.runId))?.input).toEqual(frozen);
        const before = await prisma.artifactRevision.findMany();
        await prisma.entryRevision.update({ where: { id: "entry-revision" }, data: { currentRepresentationId: null } });
        expect((await repo.getStoryDeepReadRevision("story", 1)).sourceStatus).toBe("superseded");
        await prisma.contentRepresentation.update({ where: { id: "representation" }, data: { status: "failed" } });
        expect((await repo.getStoryDeepReadRevision("story", 1)).sourceStatus).toBe("unavailable");
        expect((await repo.getStoryDeepReadArtifact("story"))?.revisions[0]?.sourceStatus).toBe("unavailable");
        await prisma.contentRepresentation.update({ where: { id: "representation" }, data: { status: "complete", blocksJson: "invalid JSON" } });
        expect((await repo.getStoryDeepReadRevision("story", 1)).sourceStatus).toBe("unavailable");
        expect(await prisma.artifactRevision.findMany()).toEqual(before);
    });
});
