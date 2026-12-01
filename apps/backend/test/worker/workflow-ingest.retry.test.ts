import { afterEach, describe, expect, it, vi } from "vitest";
import type { IngestConnector } from "@cosmos/plugin-sdk";
import type { NormalizedIngestItem } from "../../src/composition/index.js";

import {
    createIngestActions,
    createIngestWorkflowDefinition,
} from "../../src/worker/workflow-ingest.js";
import { IngestWorkflowControlService } from "../../src/modules/workflow/application/workflow-control.js";
import {
    createWorkflowHost,
    type WorkflowHostComposition,
} from "../../src/worker/workflow-host.js";
import {
    cleanupTemporaryRoots,
    createFixtureSource,
    withRepository,
} from "./workflow-ingest.fixtures.js";

afterEach(cleanupTemporaryRoots);

const RETRY_CLOCK_STEP_MS = 1_500;
const LEASE_MS = 60_000;

function createSampleItems(): readonly NormalizedIngestItem[] {
    return [
        {
            externalId: "retry-item-1",
            title: "Retry entry 1",
            summary: "Recovered after transient fetch error.",
            contentText: "Content body for retry entry 1.",
            webUrl: "https://example.test/retry-1",
            kind: "article",
            publisher: null,
            metrics: null,
            publishedAt: null,
            updatedAt: null,
            sourceLocator: { provider: "fixture", item: "retry-item-1" },
            rawPayload: "<item id=\"retry-item-1\" />",
            assets: [],
        },
        {
            externalId: "retry-item-2",
            title: "Retry entry 2",
            summary: "Also recovered on attempt 2.",
            contentText: "Content body for retry entry 2.",
            webUrl: "https://example.test/retry-2",
            kind: "article",
            publisher: null,
            metrics: null,
            publishedAt: null,
            updatedAt: null,
            sourceLocator: { provider: "fixture", item: "retry-item-2" },
            rawPayload: "<item id=\"retry-item-2\" />",
            assets: [],
        },
    ];
}

function readPayloadReference(payloadJson: string | null): string | null {
    if (!payloadJson) return null;
    const parsed: unknown = JSON.parse(payloadJson);
    if (typeof parsed !== "object" || parsed === null || !("reference" in parsed)) {
        return null;
    }
    return typeof parsed.reference === "string" ? parsed.reference : null;
}

async function driveWithClock(
    host: WorkflowHostComposition,
    runId: string,
    advanceClock: (ms: number) => void,
) {
    for (let step = 0; step < 60; step += 1) {
        await host.runLane.pollOnce();
        await host.activityWorker.pollOnce();
        await host.completionDispatcher.pollOnce();
        const current = await host.store.loadWorkflowEnvelope(runId);
        if (
            current
            && (current.status === "completed"
                || current.status === "failed"
                || current.status === "cancelled")
        ) {
            return current;
        }
        advanceClock(RETRY_CLOCK_STEP_MS);
    }
    throw new Error(`Workflow ${runId} did not reach a terminal state.`);
}

describe("Worker Ingest Workflow source.fetch@1 retries", () => {
    it("retries transient source.fetch@1 failure through PrismaWorkflowHostStore and persists entries on attempt 2", async () => {
        await withRepository("workflow-ingest-retry-success", async (repository) => {
            const source = await createFixtureSource(repository, "Retry success fixture");
            const items = createSampleItems();
            const fetchItems = vi.fn<IngestConnector["fetchItems"]>()
                .mockRejectedValueOnce(new Error("ECONNRESET transient upstream failure"))
                .mockResolvedValueOnce({ items, nextCursor: "cursor-after-retry" });

            const connector: IngestConnector = {
                id: "fixture-rss",
                description: "Retry fixture connector.",
                configVersion: "fixture-rss@1",
                capabilities: ["source:read"],
                validate: () => undefined,
                fetchItems,
            };

            // Base on Date.now() because host-action assertWorkflowActionFence checks leaseExpiresAt > new Date().
            let time = Date.now();
            const host = createWorkflowHost({
                prisma: repository.prisma,
                blobs: repository.blobs,
                definitions: [createIngestWorkflowDefinition()],
                actions: createIngestActions({
                    resolveConnector: () => connector,
                    blobs: repository.blobs,
                    domain: repository,
                    unchangedItems: repository,
                }),
                owner: "ingest-retry-worker",
                leaseMs: LEASE_MS,
                now: () => new Date(time),
            });

            const control = new IngestWorkflowControlService({
                store: host.store,
                getSourceExecutionSnapshot: async (sourceId) => (
                    await repository.getSource(sourceId) ?? null
                ),
                getCheckpointSnapshot: (sourceId) => repository.getCheckpointSnapshot(sourceId),
            });

            const queued = await control.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-retry-success-1",
            });

            const terminal = await driveWithClock(host, queued.runId, (ms) => {
                time += ms;
            });

            expect(fetchItems).toHaveBeenCalledTimes(2);
            expect(terminal.status).toBe("completed");

            const jobs = await repository.prisma.job.findMany({
                where: { workflowRunId: queued.runId, kind: "workflow-activity" },
            });
            const fetchJobs = jobs.filter(
                (job) => readPayloadReference(job.payloadJson) === "source.fetch@1",
            );
            expect(fetchJobs).toHaveLength(1);
            expect(fetchJobs[0]).toMatchObject({
                attempts: 2,
                status: "succeeded",
            });

            const feed = await repository.feed({ limit: 10 });
            expect(feed.items).toHaveLength(2);
            expect(feed.items.map((item) => item.title).sort()).toEqual([
                "Retry entry 1",
                "Retry entry 2",
            ]);
        });
    });

    it("exhausts maxAttempts on persistent source.fetch@1 failure and surfaces dependency_unavailable instead of outcome_unknown", async () => {
        await withRepository("workflow-ingest-retry-exhausted", async (repository) => {
            const source = await createFixtureSource(repository, "Retry exhausted fixture");
            const fetchItems = vi.fn<IngestConnector["fetchItems"]>()
                .mockRejectedValue(new Error("ECONNREFUSED persistent upstream outage"));

            const connector: IngestConnector = {
                id: "fixture-rss",
                description: "Retry exhaustion fixture connector.",
                configVersion: "fixture-rss@1",
                capabilities: ["source:read"],
                validate: () => undefined,
                fetchItems,
            };

            let time = Date.now();
            const host = createWorkflowHost({
                prisma: repository.prisma,
                blobs: repository.blobs,
                definitions: [createIngestWorkflowDefinition()],
                actions: createIngestActions({
                    resolveConnector: () => connector,
                    blobs: repository.blobs,
                    domain: repository,
                    unchangedItems: repository,
                }),
                owner: "ingest-retry-exhaust-worker",
                leaseMs: LEASE_MS,
                now: () => new Date(time),
            });

            const control = new IngestWorkflowControlService({
                store: host.store,
                getSourceExecutionSnapshot: async (sourceId) => (
                    await repository.getSource(sourceId) ?? null
                ),
                getCheckpointSnapshot: (sourceId) => repository.getCheckpointSnapshot(sourceId),
            });

            const queued = await control.enqueue({
                sourceId: source.id,
                triggerKind: "manual",
                idempotencyKey: "ingest-retry-exhausted-1",
            });

            const terminal = await driveWithClock(host, queued.runId, (ms) => {
                time += ms;
            });

            expect(fetchItems).toHaveBeenCalledTimes(3);
            expect(terminal.status).toBe("failed");

            const jobs = await repository.prisma.job.findMany({
                where: { workflowRunId: queued.runId, kind: "workflow-activity" },
            });
            const fetchJobs = jobs.filter(
                (job) => readPayloadReference(job.payloadJson) === "source.fetch@1",
            );
            expect(fetchJobs).toHaveLength(1);
            expect(fetchJobs[0]).toMatchObject({
                status: "failed_terminal",
                attempts: 3,
                errorCode: "dependency_unavailable",
            });
            expect(fetchJobs[0]?.errorCode).not.toBe("outcome_unknown");
        });
    });
});
