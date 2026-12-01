import { afterEach, describe, expect, it, vi } from "vitest";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { WorkflowHostConflictError, WorkflowHostError, type WorkflowEnvelope } from "@cosmos/backend";
import { WorkflowController } from "../../../src/modules/workflow/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function envelope(status: WorkflowEnvelope["status"]): WorkflowEnvelope {
    return {
        runId: "run-1",
        idempotencyKey: "k1",
        definition: { key: "cosmos.ingest", version: "1", manifestHash: "builtin:cosmos.ingest@1:source-snapshot-v3" },
        inputSnapshot: {},
        productRun: { status: "queued", sourceId: "source-1", triggerKind: "manual" },
        status,
        resumeRequired: false,
        createdAt: "2026-09-10T00:00:00.000Z",
        updatedAt: "2026-09-10T00:00:00.000Z",
        startedAt: null,
        finishedAt: null,
    };
}

function makeController(input: {
    runs?: Record<string, unknown>;
    store?: Record<string, unknown>;
    control?: Record<string, unknown>;
}) {
    return withPipes(new WorkflowController(
        (input.runs ?? {}) as never,
        input.store as never,
        input.control as never,
    ));
}

describe("WorkflowController run control (RUN-004 / ADR-0016)", () => {
    it("cancelRun returns cancelled explanation and maps 404/409", async () => {
        const controller = makeController({ store: { cancelWorkflowRun: async () => envelope("cancelled") } });
        const result = await controller.cancelRun("run-1", {});
        expect(result).toMatchObject({ action: "cancelled", run: { id: "run-1", status: "cancelled" } });
        expect(result.reuse).toBeTruthy();
        expect(result.sideEffects).toBeTruthy();

        await expect(makeController({
            store: { cancelWorkflowRun: async () => { throw new WorkflowHostError("not_found", "missing"); } },
        }).cancelRun("missing", {})).rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            store: { cancelWorkflowRun: async () => { throw new WorkflowHostConflictError("terminal"); } },
        }).cancelRun("run-1", {})).rejects.toBeInstanceOf(ConflictException);
    });

    it("recoverRun, rerunRun and listRuns respect workflow host availability", async () => {
        await expect(makeController({ store: { recoverWorkflowRun: async () => envelope("running") } }).recoverRun("run-1", {}))
            .resolves.toMatchObject({ action: "recovered", run: { id: "run-1" } });

        await expect(makeController({ control: { rerun: async () => envelope("queued") } }).rerunRun("run-1", {}, "rerun-key"))
            .resolves.toMatchObject({ action: "rerun", run: { id: "run-1", status: "queued" } });

        await expect(makeController({}).rerunRun("run-1", {}, "rerun-key")).rejects.toBeInstanceOf(ConflictException);

        const list = await makeController({ store: { listWorkflowRuns: vi.fn(async () => [envelope("failed")]) } }).listRuns(undefined, "10");
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ id: "run-1", status: "failed" });

        await expect(makeController({}).listRuns(undefined, "10")).rejects.toBeInstanceOf(ConflictException);
    });

    it("maps internal waiting/completed workflow states and projects attempts without lease tokens", async () => {
        const loadWorkflowEnvelope = vi.fn();
        const controller = makeController({ store: { loadWorkflowEnvelope } });
        const base = {
            runId: "workflow-run-1", idempotencyKey: "run-1",
            definition: { key: "cosmos.ingest", version: "1", manifestHash: "builtin:ingest" },
            inputSnapshot: {}, productRun: { sourceId: "source-1", triggerKind: "manual" },
            resumeRequired: false, createdAt: "2026-08-16T00:00:00.000Z", updatedAt: "2026-08-16T00:00:01.000Z",
            startedAt: "2026-08-16T00:00:00.100Z", finishedAt: null,
        };
        loadWorkflowEnvelope.mockResolvedValue({ ...base, status: "waiting" });
        await expect(controller.run("workflow-run-1")).resolves.toMatchObject({ status: "running" });
        loadWorkflowEnvelope.mockResolvedValue({ ...base, status: "completed", finishedAt: "2026-08-16T00:00:01.000Z" });
        await expect(controller.run("workflow-run-1")).resolves.toMatchObject({ status: "succeeded", finishedAt: "2026-08-16T00:00:01.000Z" });

        const attempt = {
            id: "job-1:attempt:1", jobId: "job-1", number: 1, workerId: "worker-1", workerInstanceId: "worker-1",
            ownerEpoch: 0, ownerSessionId: null, status: "succeeded" as const,
            leaseAcquiredAt: "2026-08-08T00:00:00.000Z", leaseExpiresAt: "2026-08-08T00:01:00.000Z",
            lastHeartbeatAt: null, finishedAt: "2026-08-08T00:00:01.000Z", error: null,
        };
        const attemptController = makeController({
            runs: {
                listWorkflowAttempts: vi.fn().mockResolvedValue([attempt]),
                getWorkflowAttempt: vi.fn().mockResolvedValue(attempt),
            },
        });
        const page = await attemptController.attempts("job-1");
        expect(page.items).toEqual([attempt]);
        expect(page.items[0]).not.toHaveProperty("leaseToken");
        await expect(attemptController.attempt("job-1:attempt:1")).resolves.toEqual(attempt);
    });
});

describe("WorkflowController SSE", () => {
    afterEach(() => { delete process.env.COSMOS_SSE_REPLAY_LIMIT; });

    it("requests a snapshot when the replay window cannot be filled", async () => {
        process.env.COSMOS_SSE_REPLAY_LIMIT = "1";
        const controller = new WorkflowController({
            events: vi.fn().mockResolvedValue([
                { id: "1", type: "run.queued.v1", version: "v1", occurredAt: "2026-08-08T00:00:00.000Z", payload: { runId: "run-1" } },
                { id: "2", type: "feed.updated.v1", version: "v1", occurredAt: "2026-08-08T00:00:01.000Z", payload: { storyId: "story-1" } },
            ]),
            latestEventSequence: vi.fn().mockResolvedValue(2),
        } as never);
        const observable = controller.events(undefined, "0");
        const event = await new Promise<{ data: string }>((resolve) => {
            let subscription: { unsubscribe(): void };
            subscription = observable.subscribe({
                next: (value) => {
                    resolve(value as { data: string });
                    subscription.unsubscribe();
                },
            });
        });
        const payload = JSON.parse(event.data) as { type: string; payload: { latestEventId: string } };
        expect(payload.type).toBe("snapshot_required");
        expect(payload.payload.latestEventId).toBe("2");
    });
});
