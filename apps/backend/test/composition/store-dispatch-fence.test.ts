import { expect, it } from "vitest";
import { withTestDatabase } from "../fixtures/storage-index.fixtures.js";
import { PrismaWorkflowHostStore } from "../../src/modules/workflow/adapters/workflow-host-store.js";
import { activityRequest, completionFor, createRunningRun, seedPendingActivity } from "../modules/workflow/workflow-host-store.fixtures.js";

it("allows only one current lease holder to consume an Activity dispatch fence", async () => {
    await withTestDatabase("workflow-dispatch-fence", async (database) => {
        database.deploy();
        const storeA = new PrismaWorkflowHostStore(database.openClient());
        const storeB = new PrismaWorkflowHostStore(database.openClient());
        const run = await createRunningRun(storeA, "dispatch-fence-race", "worker-a");
        const request = activityRequest(run.runId, "dispatch-fence-race");
        const pending = await storeA.startAction(request);
        if (pending.status !== "pending") throw new Error("expected pending Activity receipt");
        await seedPendingActivity(storeA, request, pending.receipt);
        const job = await storeA.claimActivityJob({ owner: "worker-a", leaseMs: 5_000 });
        if (!job) throw new Error("expected Activity Job claim");
        const runLease = await storeA.claimRun({
            owner: "worker-a",
            leaseMs: 5_000,
            runId: run.runId,
            purpose: "activity",
        });
        if (!runLease) throw new Error("expected current Run lease");
        const input = {
            jobLease: { jobId: job.id, leaseToken: job.leaseToken, owner: job.leaseOwner },
            runLease,
            now: new Date(),
        };

        const results = await Promise.all([
            storeA.consumeActivityDispatch(input),
            storeB.consumeActivityDispatch(input),
        ]);

        expect(results.filter((result) => result.accepted)).toHaveLength(1);
        const persisted = await storeA.prisma.job.findUniqueOrThrow({ where: { id: job.id } });
        expect(persisted.dispatchAuthorizedAt).not.toBeNull();
    });
});

it("does not reclaim a fenced Activity and terminalizes it as outcome_unknown", async () => {
    await withTestDatabase("workflow-dispatch-recovery", async (database) => {
        database.deploy();
        const store = new PrismaWorkflowHostStore(database.openClient());
        const run = await createRunningRun(store, "dispatch-fence-recovery", "worker-a");
        const request = activityRequest(run.runId, "dispatch-fence-recovery");
        const pending = await store.startAction(request);
        if (pending.status !== "pending") throw new Error("expected pending Activity receipt");
        await seedPendingActivity(store, request, pending.receipt);
        const claimAt = new Date("2026-08-14T00:01:00.000Z");
        const job = await store.claimActivityJob({ owner: "worker-a", leaseMs: 1_000, now: claimAt });
        if (!job) throw new Error("expected Activity Job claim");
        const runLease = await store.claimRun({
            owner: "worker-a",
            leaseMs: 1_000,
            runId: run.runId,
            purpose: "activity",
            now: claimAt,
        });
        if (!runLease) throw new Error("expected current Run lease");
        const oldJobLease = { jobId: job.id, leaseToken: job.leaseToken, owner: job.leaseOwner };
        expect(await store.consumeActivityDispatch({ jobLease: oldJobLease, runLease, now: claimAt }))
            .toMatchObject({ accepted: true });

        const takeoverAt = new Date(claimAt.getTime() + 1_001);
        const reclaimed = await store.claimActivityJob({ owner: "worker-b", leaseMs: 1_000, now: takeoverAt });

        expect(reclaimed).toBeNull();
        await expect(store.prisma.job.findUniqueOrThrow({ where: { id: job.id } }))
            .resolves.toMatchObject({ status: "failed_terminal", errorCode: "outcome_unknown" });
        await expect(store.prisma.workflowCompletion.findUnique({ where: { jobId: job.id } }))
            .resolves.toMatchObject({ status: "queued" });
        await expect(store.prisma.workflowRun.findUniqueOrThrow({ where: { id: run.runId } }))
            .resolves.toMatchObject({
                status: "failed",
                errorMessage: "Activity dispatch outcome is unknown; the external request may already have been sent.",
                runLeaseOwner: null,
                runLeaseToken: null,
                runLeaseExpiresAt: null,
                resumeRequired: false,
            });
        expect(await store.completeActivity({
            jobLease: oldJobLease,
            runLease,
            result: { status: "succeeded", result: { candidates: [] } },
            completion: completionFor(request, job.id, { status: "completed", result: { candidates: [] } }),
            now: takeoverAt,
        })).toMatchObject({ accepted: false });
    });
});

it("allows an active lease holder to transition a dispatched Activity to retry_wait and reclaim it cleanly on the next attempt", async () => {
    await withTestDatabase("workflow-dispatch-retry-wait", async (database) => {
        database.deploy();
        const store = new PrismaWorkflowHostStore(database.openClient());
        const claimAt = new Date("2026-08-14T00:01:00.000Z");
        const run = await createRunningRun(store, "dispatch-fence-retry", "worker-a", claimAt);
        const request = activityRequest(run.runId, "dispatch-fence-retry");
        const pending = await store.startAction(request);
        if (pending.status !== "pending") throw new Error("expected pending Activity receipt");
        await seedPendingActivity(store, request, pending.receipt);

        const attempt1 = await store.claimActivityJob({ owner: "worker-a", leaseMs: 5_000, now: claimAt });
        if (!attempt1 || attempt1.attempts !== 1) throw new Error("expected Attempt 1 Activity Job claim");
        const runLease = await store.claimRun({
            owner: "worker-a",
            leaseMs: 5_000,
            runId: run.runId,
            purpose: "activity",
            now: claimAt,
        });
        if (!runLease) throw new Error("expected current Run lease");
        const attempt1Lease = { jobId: attempt1.id, leaseToken: attempt1.leaseToken, owner: attempt1.leaseOwner };
        expect(await store.consumeActivityDispatch({ jobLease: attempt1Lease, runLease, now: claimAt }))
            .toMatchObject({ accepted: true, alreadyConsumed: false });

        expect(await store.completeActivity({
            jobLease: attempt1Lease,
            runLease,
            result: { status: "retry_wait", errorCode: "rate_limited", error: "429", retryDelayMs: 500 },
            now: claimAt,
        })).toMatchObject({ accepted: true, jobStatus: "retry_wait", completion: null });

        await expect(store.prisma.job.findUniqueOrThrow({ where: { id: attempt1.id } })).resolves.toMatchObject({
            status: "retry_wait",
            dispatchAuthorizedAt: null,
            leaseOwner: null,
            errorCode: "rate_limited",
        });
        await expect(store.prisma.workflowCompletion.findUnique({ where: { jobId: attempt1.id } }))
            .resolves.toBeNull();

        const beforeBackoff = await store.claimActivityJob({
            owner: "worker-a",
            leaseMs: 5_000,
            now: new Date(claimAt.getTime() + 100),
        });
        expect(beforeBackoff).toBeNull();

        const retryAt = new Date(claimAt.getTime() + 500);
        const attempt2 = await store.claimActivityJob({ owner: "worker-a", leaseMs: 5_000, now: retryAt });
        if (!attempt2) throw new Error("expected Attempt 2 Activity Job claim");
        expect(attempt2.attempts).toBe(2);

        expect(await store.completeActivity({
            jobLease: attempt1Lease,
            runLease,
            result: { status: "succeeded", result: { candidates: [] } },
            completion: completionFor(request, attempt1.id, { status: "completed", result: { candidates: [] } }),
            now: retryAt,
        })).toMatchObject({ accepted: false });

        const attempt2Lease = { jobId: attempt2.id, leaseToken: attempt2.leaseToken, owner: attempt2.leaseOwner };
        expect(await store.consumeActivityDispatch({ jobLease: attempt2Lease, runLease, now: retryAt }))
            .toMatchObject({ accepted: true, alreadyConsumed: false });

        expect(await store.completeActivity({
            jobLease: attempt2Lease,
            runLease,
            result: { status: "succeeded", result: { candidates: [] } },
            completion: completionFor(request, attempt2.id, { status: "completed", result: { candidates: [] } }),
            now: retryAt,
        })).toMatchObject({ accepted: true, jobStatus: "succeeded" });

        const persistedAfterSuccess = await store.prisma.job.findUniqueOrThrow({ where: { id: attempt2.id } });
        expect(persistedAfterSuccess.dispatchAuthorizedAt).not.toBeNull();
        expect(persistedAfterSuccess.errorCode).toBeNull();
    });
});

it("still fences as outcome_unknown if the retry attempt crashes after consuming dispatch", async () => {
    await withTestDatabase("workflow-dispatch-retry-crash", async (database) => {
        database.deploy();
        const store = new PrismaWorkflowHostStore(database.openClient());
        const claimAt = new Date("2026-08-14T00:01:00.000Z");
        const run = await createRunningRun(store, "dispatch-fence-retry-crash", "worker-a", claimAt);
        const request = activityRequest(run.runId, "dispatch-fence-retry-crash");
        const pending = await store.startAction(request);
        if (pending.status !== "pending") throw new Error("expected pending Activity receipt");
        await seedPendingActivity(store, request, pending.receipt);

        const attempt1 = await store.claimActivityJob({ owner: "worker-a", leaseMs: 1_000, now: claimAt });
        if (!attempt1) throw new Error("expected Attempt 1 Activity Job claim");
        const runLease1 = await store.claimRun({
            owner: "worker-a",
            leaseMs: 1_000,
            runId: run.runId,
            purpose: "activity",
            now: claimAt,
        });
        if (!runLease1) throw new Error("expected Attempt 1 Run lease");
        const attempt1Lease = { jobId: attempt1.id, leaseToken: attempt1.leaseToken, owner: attempt1.leaseOwner };
        expect(await store.consumeActivityDispatch({ jobLease: attempt1Lease, runLease: runLease1, now: claimAt }))
            .toMatchObject({ accepted: true, alreadyConsumed: false });
        expect(await store.completeActivity({
            jobLease: attempt1Lease,
            runLease: runLease1,
            result: { status: "retry_wait", errorCode: "rate_limited", error: "429", retryDelayMs: 500 },
            now: claimAt,
        })).toMatchObject({ accepted: true, jobStatus: "retry_wait", completion: null });

        const retryAt = new Date(claimAt.getTime() + 500);
        const attempt2 = await store.claimActivityJob({ owner: "worker-a", leaseMs: 1_000, now: retryAt });
        if (!attempt2 || attempt2.attempts !== 2) throw new Error("expected Attempt 2 Activity Job claim");
        const runLease2 = await store.claimRun({
            owner: "worker-a",
            leaseMs: 1_000,
            runId: run.runId,
            purpose: "activity",
            now: retryAt,
        });
        if (!runLease2) throw new Error("expected Attempt 2 Run lease");
        const attempt2Lease = { jobId: attempt2.id, leaseToken: attempt2.leaseToken, owner: attempt2.leaseOwner };
        expect(await store.consumeActivityDispatch({ jobLease: attempt2Lease, runLease: runLease2, now: retryAt }))
            .toMatchObject({ accepted: true, alreadyConsumed: false });

        const takeoverAt = new Date(retryAt.getTime() + 1_001);
        const reclaimed = await store.claimActivityJob({ owner: "worker-b", leaseMs: 1_000, now: takeoverAt });

        expect(reclaimed).toBeNull();
        await expect(store.prisma.job.findUniqueOrThrow({ where: { id: attempt2.id } }))
            .resolves.toMatchObject({ status: "failed_terminal", errorCode: "outcome_unknown" });
        await expect(store.prisma.workflowCompletion.findUnique({ where: { jobId: attempt2.id } }))
            .resolves.toMatchObject({ status: "queued" });
        await expect(store.prisma.workflowRun.findUniqueOrThrow({ where: { id: run.runId } }))
            .resolves.toMatchObject({
                status: "failed",
                errorMessage: "Activity dispatch outcome is unknown; the external request may already have been sent.",
                runLeaseOwner: null,
                runLeaseToken: null,
                runLeaseExpiresAt: null,
                resumeRequired: false,
            });
    });
});
