import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { StoryAgentCandidate } from "@cosmos/api-views";
import { createFixtureSource, withRepository } from "../../fixtures/storage-index.fixtures.js";
import { PrismaStoryAgentCandidateRepository } from "../../../src/modules/story/adapters/story-agent-candidates-adapter.js";
import { StoryAgentCandidates } from "../../../src/modules/story/application/story-agent-candidates.js";
import type { HostActionExecutionFence } from "../../../src/modules/workflow/index.js";
it("saves without formal writes, accepts atomically, rejects repeats and stale inputs", async () => {
    await withRepository("story-agent-candidates", async (_repository, prisma) => {
        await prisma.story.create({ data: { id: "story", kind: "document" } });
        const timeRange = { start: { exact: "2026-09-14T09:30:00.000Z", exactPrecision: "second", fallback: null }, end: null };
        await prisma.storyRevision.create({ data: { id: "base", storyId: "story", title: "Original", timeRangeJson: JSON.stringify(timeRange) } });
        await prisma.story.update({ where: { id: "story" }, data: { currentRevisionId: "base" } });
        const port = new PrismaStoryAgentCandidateRepository(prisma);
        const candidate = (): StoryAgentCandidate => ({
            id: randomUUID(), storyId: "story", storyRevisionId: "base", producer: "agent",
            producerVersion: "story-agent@1", provider: "fake", model: "fixture", inputSources: [],
            confidence: null, createdAt: "2026-10-08T12:00:00.000Z",
            proposal: { task: "story.summarize", title: "Suggested", summary: "Summary", keyFacts: [] },
        });
        const accepted = candidate();
        const stale = candidate();
        const rejected = candidate();
        await port.save(accepted);
        expect(await port.get(accepted.id)).not.toHaveProperty("cost");
        const zeroCost = { ...candidate(), id: "zero-cost", cost: { input: 0, output: 0, total: 0, currency: "USD" } };
        await port.save(zeroCost);
        expect(await port.get(zeroCost.id)).toMatchObject({ cost: { input: 0, output: 0, total: 0, currency: "USD" } });
        await port.save(stale);
        await port.save(rejected);
        expect(await prisma.storyRevision.count()).toBe(1);
        expect(await prisma.domainEvent.count()).toBe(4);
        expect(await port.decide({ candidateId: rejected.id, decision: "reject", actorId: "human" }))
            .toMatchObject({ status: "rejected" });
        expect(await prisma.storyRevision.count()).toBe(1);
        expect(await port.decide({ candidateId: accepted.id, decision: "accept", actorId: "human" }))
            .toMatchObject({ status: "accepted" });
        const current = await prisma.story.findUniqueOrThrow({ where: { id: "story" }, include: { currentRevision: true } });
        expect(current.currentRevision).toMatchObject({ title: "Suggested", producer: "human" });
        expect(JSON.parse(current.currentRevision!.timeRangeJson!)).toEqual(timeRange);
        expect(await prisma.storyRevision.count()).toBe(2);
        await expect(port.decide({ candidateId: accepted.id, decision: "accept", actorId: "human" }))
            .rejects.toThrow("decision conflict");
        await expect(port.decide({ candidateId: stale.id, decision: "accept", actorId: "human" }))
            .rejects.toThrow("input changed");
        expect(await prisma.storyAgentCandidate.findUniqueOrThrow({ where: { id: stale.id } })).toMatchObject({ status: "pending" });
        expect(await prisma.domainEvent.count()).toBe(7);
        await expect(port.save({ ...candidate(), storyRevisionId: "missing" })).rejects.toThrow("revision mismatch");
    });
});

it("rolls back all relations and audit when a later relation fails", async () => {
    await withRepository("story-agent-atomic", async (repository, prisma) => {
        await prisma.story.create({ data: { id: "story", kind: "document" } });
        const timeRange = { start: { exact: "2026-09-14T09:30:00.000Z", exactPrecision: "second", fallback: null }, end: null };
        await prisma.storyRevision.create({ data: { id: "base", storyId: "story", title: "Original", timeRangeJson: JSON.stringify(timeRange) } });
        await prisma.story.update({ where: { id: "story" }, data: { currentRevisionId: "base" } });
        const source = await createFixtureSource(repository, { name: "Candidate relations", config: {} });
        for (const id of ["a", "b"]) await prisma.entry.create({ data: { id, sourceInstanceId: source.id, canonicalExternalId: id, storyId: "story" } });
        const port = new PrismaStoryAgentCandidateRepository(prisma);
        const candidate: StoryAgentCandidate = {
            id: "relations", storyId: "story", storyRevisionId: "base", producer: "agent",
            producerVersion: "story-agent@1", provider: "fake", model: "fixture", inputSources: [],
            confidence: null, createdAt: "2026-10-08T12:00:00.000Z",
            proposal: { task: "story.extract-relations", relations: [
                { sourceEntryId: "a", targetEntryId: "b", type: "near_duplicate_of", reason: "similar", evidence: [] },
                { sourceEntryId: "a", targetEntryId: "missing", type: "near_duplicate_of", reason: "invalid", evidence: [] },
            ] },
        };
        await port.save(candidate);
        const eventCount = await prisma.domainEvent.count();
        await expect(port.decide({ candidateId: candidate.id, decision: "accept", actorId: "human" })).rejects.toThrow();
        expect(await prisma.entryRelation.count()).toBe(0);
        expect(await prisma.domainEvent.count()).toBe(eventCount);
        expect(await prisma.storyAgentCandidate.findUniqueOrThrow({ where: { id: candidate.id } })).toMatchObject({ status: "pending" });
    });
});

it("lists global candidates with status filter, storyTitle projection, sourceStatus and empty state", async () => {
    await withRepository("story-agent-candidates-global", async (repository, prisma) => {
        const port = new PrismaStoryAgentCandidateRepository(prisma);
        const service = new StoryAgentCandidates(port);
        const summaryAuthority = { allowedProfiles: ["summary-only"] as const };

        expect(await service.listGlobal({}, summaryAuthority)).toEqual([]);

        const source = await createFixtureSource(repository, { name: "Global candidate source", config: {} });
        await prisma.story.create({ data: { id: "story-1", kind: "document" } });
        await prisma.storyRevision.create({ data: { id: "rev-1", storyId: "story-1", title: "Story One" } });
        await prisma.story.update({ where: { id: "story-1" }, data: { currentRevisionId: "rev-1" } });

        await prisma.story.create({ data: { id: "story-2", kind: "document" } });
        await prisma.storyRevision.create({ data: { id: "rev-2", storyId: "story-2", title: "Story Two" } });
        await prisma.story.update({ where: { id: "story-2" }, data: { currentRevisionId: "rev-2" } });

        await prisma.entry.create({ data: { id: "entry-1", sourceInstanceId: source.id, canonicalExternalId: "e1", storyId: "story-1" } });
        await prisma.observation.create({ data: { id: "obs-1", sourceInstanceId: source.id, entryId: "entry-1", externalKey: "e1", sourceLocatorJson: "{}" } });
        await prisma.entryRevision.create({ data: { id: "er-1", entryId: "entry-1", revision: 1, title: "Entry 1", contentText: "Body 1", contentFingerprint: "fp-1", evidenceObservationId: "obs-1" } });
        await prisma.contentRepresentation.create({
            data: { id: "rep-1", entryRevisionId: "er-1", representationVersion: 1, parserVersion: "p@1", status: "complete", blocksJson: "[]", contentText: "Body 1", qualitySignalsJson: "{}" },
        });
        await prisma.entryRevision.update({ where: { id: "er-1" }, data: { currentRepresentationId: "rep-1" } });
        await prisma.entry.update({ where: { id: "entry-1" }, data: { currentRevisionId: "er-1" } });

        await prisma.entry.create({ data: { id: "entry-2", sourceInstanceId: source.id, canonicalExternalId: "e2", storyId: "story-2" } });
        await prisma.observation.create({ data: { id: "obs-2", sourceInstanceId: source.id, entryId: "entry-2", externalKey: "e2", sourceLocatorJson: "{}" } });
        await prisma.entryRevision.create({ data: { id: "er-2", entryId: "entry-2", revision: 1, title: "Entry 2", contentText: "Body 2", contentFingerprint: "fp-2", evidenceObservationId: "obs-2" } });
        await prisma.contentRepresentation.create({
            data: { id: "rep-2", entryRevisionId: "er-2", representationVersion: 1, parserVersion: "p@1", status: "complete", blocksJson: "[]", contentText: "Body 2", qualitySignalsJson: "{}" },
        });
        await prisma.entryRevision.update({ where: { id: "er-2" }, data: { currentRepresentationId: "rep-2" } });
        await prisma.entry.update({ where: { id: "entry-2" }, data: { currentRevisionId: "er-2" } });

        const cand1: StoryAgentCandidate = {
            id: "cand-1", storyId: "story-1", storyRevisionId: "rev-1", producer: "agent",
            producerVersion: "story-agent@1", provider: "fake", model: "fixture",
            inputSources: [{ entryRevisionId: "er-1", representationVersion: 1 }],
            confidence: null, createdAt: "2026-10-08T10:00:00.000Z",
            proposal: { task: "story.summarize", title: "Suggested One", summary: "Summary 1", keyFacts: [] },
        };
        const cand2: StoryAgentCandidate = {
            id: "cand-2", storyId: "story-2", storyRevisionId: "rev-2", producer: "agent",
            producerVersion: "story-agent@1", provider: "fake", model: "fixture",
            inputSources: [{ entryRevisionId: "er-2", representationVersion: 1 }],
            confidence: null, createdAt: "2026-10-08T11:00:00.000Z",
            proposal: { task: "story.review-content-quality", findings: [] },
        };
        const cand3: StoryAgentCandidate = {
            id: "cand-3", storyId: "story-1", storyRevisionId: "rev-1", producer: "agent",
            producerVersion: "story-agent@1", provider: "fake", model: "fixture",
            inputSources: [],
            confidence: null, createdAt: "2026-10-08T12:00:00.000Z",
            proposal: { task: "story.summarize", title: "Accepted One", summary: "Summary 3", keyFacts: [] },
        };

        await port.save(cand1);
        await port.save(cand2);
        await port.save(cand3);
        await port.decide({ candidateId: cand2.id, decision: "reject", actorId: "human" });
        await port.decide({ candidateId: cand3.id, decision: "accept", actorId: "human" });

        // Supersede entry-1's representation so cand1 shows sourceStatus: "superseded"
        await prisma.contentRepresentation.create({
            data: { id: "rep-1-v2", entryRevisionId: "er-1", representationVersion: 2, parserVersion: "p@2", status: "complete", blocksJson: "[]", contentText: "Body 1 v2", qualitySignalsJson: "{}" },
        });
        await prisma.entryRevision.update({ where: { id: "er-1" }, data: { currentRepresentationId: "rep-1-v2" } });

        const all = await service.listGlobal({}, summaryAuthority);
        expect(all).toHaveLength(3);
        expect(all.map((item) => [item.candidate.id, item.status, item.storyTitle, item.sourceStatus])).toEqual([
            ["cand-3", "accepted", "Accepted One", "current"],
            ["cand-2", "rejected", "Story Two", "current"],
            ["cand-1", "pending", "Accepted One", "superseded"],
        ]);

        const pendingOnly = await service.listGlobal({ status: "pending" }, summaryAuthority);
        expect(pendingOnly.map((item) => item.candidate.id)).toEqual(["cand-1"]);

        const rejectedOnly = await service.listGlobal({ status: "rejected" }, summaryAuthority);
        expect(rejectedOnly.map((item) => item.candidate.id)).toEqual(["cand-2"]);

        const limited = await service.listGlobal({ limit: 2 }, summaryAuthority);
        expect(limited.map((item) => item.candidate.id)).toEqual(["cand-3", "cand-2"]);

        await expect(service.listGlobal({ limit: 0 }, summaryAuthority)).rejects.toThrow("Invalid Story candidate limit");
        await expect(service.listGlobal({ limit: 101 }, summaryAuthority)).rejects.toThrow("Invalid Story candidate limit");
    });
});

it("emits story.agent_candidate_created.v1 once on saveGenerated and does not duplicate on idempotent replay", async () => {
    await withRepository("story-agent-candidates-sse", async (_repository, prisma) => {
        await prisma.story.create({ data: { id: "story-sse", kind: "document" } });
        await prisma.storyRevision.create({ data: { id: "rev-sse", storyId: "story-sse", title: "Original" } });
        await prisma.story.update({ where: { id: "story-sse" }, data: { currentRevisionId: "rev-sse" } });

        const now = new Date();
        const expiry = new Date(now.getTime() + 600_000);
        const runId = "run-sse-1";
        await prisma.workflowRun.create({
            data: {
                id: runId,
                stateJson: "{}",
                kernelRevision: 2,
                status: "running",
                definitionKey: "cosmos.story-agent",
                definitionVersion: "1",
                manifestHash: "builtin:cosmos.story-agent@1:model-v3",
                runLeaseOwner: "host",
                runLeaseToken: "run-token",
                runLeaseExpiresAt: expiry,
                createdAt: now,
                updatedAt: now,
            },
        });
        const activity = {
            key: "story.agent.save",
            path: "root",
            seq: 2,
            kind: "action" as const,
            fingerprint: "sha256:save",
        };
        const job = await prisma.job.create({
            data: {
                workflowRunId: runId,
                workflowKernelRevision: 2,
                kind: "workflow-activity",
                status: "leased",
                attempts: 1,
                leaseOwner: "host",
                leaseToken: "job-token",
                leaseExpiresAt: expiry,
                idempotencyKey: `${runId}:story.agent.save`,
                payloadJson: JSON.stringify({ activity }),
            },
        });
        const fence: HostActionExecutionFence = {
            workflowRunId: runId,
            kernelRevision: 2,
            activity,
            jobId: job.id,
            attempt: 1,
            jobLeaseToken: "job-token",
            runLeaseToken: "run-token",
        };

        const port = new PrismaStoryAgentCandidateRepository(prisma);
        const candidate: StoryAgentCandidate = {
            id: `story-candidate-${runId}`,
            storyId: "story-sse",
            storyRevisionId: "rev-sse",
            producer: "agent",
            producerVersion: "story-agent@1",
            provider: "fake",
            model: "fixture",
            inputSources: [],
            confidence: null,
            createdAt: "2026-10-08T12:00:00.000Z",
            proposal: { task: "story.summarize", title: "Suggested", summary: "Summary", keyFacts: [] },
        };

        await port.saveGenerated(candidate, fence);
        await port.saveGenerated(candidate, fence);

        const events = await prisma.domainEvent.findMany({
            where: { workflowRunId: runId, type: "story.agent_candidate_created.v1" },
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
            type: "story.agent_candidate_created.v1",
            aggregateType: "Story",
            aggregateId: "story-sse",
            workflowRunId: runId,
            idempotencyKey: `story-agent-candidate-created:${candidate.id}`,
        });
        expect(JSON.parse(events[0]!.payloadJson)).toEqual({
            candidateId: candidate.id,
            storyId: "story-sse",
            storyRevisionId: "rev-sse",
            task: "story.summarize",
        });
    });
});

it("hasPendingForRevision matches exact story, revision, task, and pending status", async () => {
    await withRepository("story-agent-candidates-pending", async (_repository, prisma) => {
        await prisma.story.create({ data: { id: "story-1", kind: "document" } });
        await prisma.storyRevision.create({ data: { id: "rev-1", storyId: "story-1", revision: 1, title: "One" } });
        await prisma.storyRevision.create({ data: { id: "rev-2", storyId: "story-1", revision: 2, title: "Two" } });
        await prisma.story.update({ where: { id: "story-1" }, data: { currentRevisionId: "rev-1" } });
        await prisma.story.create({ data: { id: "story-2", kind: "document" } });
        await prisma.storyRevision.create({ data: { id: "rev-other", storyId: "story-2", revision: 1, title: "Other" } });
        await prisma.story.update({ where: { id: "story-2" }, data: { currentRevisionId: "rev-other" } });

        const port = new PrismaStoryAgentCandidateRepository(prisma);
        const base = {
            storyId: "story-1",
            storyRevisionId: "rev-1",
            producer: "agent" as const,
            producerVersion: "story-agent@1",
            provider: "fake",
            model: "fixture",
            inputSources: [],
            confidence: null,
            createdAt: "2026-10-08T12:00:00.000Z",
        };

        await port.save({
            ...base,
            id: "cand-pending-summary",
            proposal: { task: "story.summarize", title: "T", summary: "S", keyFacts: [] },
        });
        await port.save({
            ...base,
            id: "cand-accepted-rel",
            proposal: { task: "story.extract-relations", relations: [] },
        });
        await port.save({
            ...base,
            id: "cand-rejected-quality",
            proposal: { task: "story.review-content-quality", findings: [] },
        });
        await port.decide({ candidateId: "cand-accepted-rel", decision: "accept", actorId: "human" });
        await port.decide({ candidateId: "cand-rejected-quality", decision: "reject", actorId: "human" });

        expect(await port.hasPendingForRevision("story-1", "rev-1", "story.summarize")).toBe(true);
        expect(await port.hasPendingForRevision("story-1", "rev-1", "story.extract-relations")).toBe(false);
        expect(await port.hasPendingForRevision("story-1", "rev-1", "story.review-content-quality")).toBe(false);
        expect(await port.hasPendingForRevision("story-1", "rev-2", "story.summarize")).toBe(false);
        expect(await port.hasPendingForRevision("story-2", "rev-1", "story.summarize")).toBe(false);
    });
});
