import { describe, expect, it, vi } from "vitest";
import {
    BadRequestException,
    ConflictException,
    InternalServerErrorException,
    NotFoundException,
} from "@nestjs/common";
import { CollectionPlanNotFoundError, SourceNotFoundError, WorkflowHostConflictError } from "@cosmos/backend";
import { SourcesController } from "../../../src/modules/sources/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const plan = {
    id: "plan:s1",
    name: "主账号动态每 30 分钟",
    sourceId: "s1",
    connectionId: "c1",
    mediaPolicy: null,
    overlapPolicy: "forbid",
    enabled: true,
    revisionId: "1",
    scheduleIntervalMs: 1_800_000,
    webhook: null,
    createdAt: "2026-09-20T08:00:00.000Z",
    updatedAt: "2026-09-20T08:00:00.000Z",
};

function makeController(
    sourcesPort: Record<string, unknown>,
    opts: { sourceProbe?: Record<string, unknown>; workflowControl?: Record<string, unknown>; logger?: Record<string, unknown> } = {},
) {
    return withPipes(new SourcesController(
        sourcesPort as never,
        (opts.sourceProbe ?? {}) as never,
        (opts.workflowControl ?? { enqueue: vi.fn() }) as never,
        opts.logger as never,
    ));
}

describe("SourcesController collection plans (ADR-0023 / ADR-0024)", () => {
    it("lists and reads collection plans", async () => {
        const controller = makeController({
            listCollectionPlans: vi.fn(async () => [plan]),
            getCollectionPlan: vi.fn(async (id: string) => (id === "plan:s1" ? plan : null)),
        });
        await expect(controller.listCollectionPlans()).resolves.toHaveLength(1);
        await expect(controller.collectionPlan("plan:s1")).resolves.toMatchObject({
            id: "plan:s1",
            scheduleIntervalMs: 1_800_000,
        });
    });

    it("maps a missing collection plan to 404", async () => {
        const controller = makeController({ getCollectionPlan: vi.fn(async () => null) });
        await expect(controller.collectionPlan("missing")).rejects.toBeInstanceOf(NotFoundException);
    });

    it("rotates and revokes the webhook entry through the plan endpoints", async () => {
        const entry = { planId: "plan:s1", entryPath: "/hooks/collection-plans/tok_abc", credential: "plaintext-once" };
        const repo = {
            rotateCollectionPlanWebhookEntry: vi.fn(async () => entry),
            revokeCollectionPlanWebhookEntry: vi.fn(async () => ({ ...plan, webhook: null })),
        };
        const controller = makeController(repo);
        await expect(controller.rotateCollectionPlanWebhookEntry("plan:s1")).resolves.toEqual(entry);
        await expect(controller.revokeCollectionPlanWebhookEntry("plan:s1")).resolves.toMatchObject({ id: "plan:s1", webhook: null });
        expect(repo.rotateCollectionPlanWebhookEntry).toHaveBeenCalledWith("plan:s1");
        expect(repo.revokeCollectionPlanWebhookEntry).toHaveBeenCalledWith("plan:s1");
    });

    it("maps a missing plan on the webhook endpoints to 404", async () => {
        const controller = makeController({
            rotateCollectionPlanWebhookEntry: vi.fn(async () => { throw new CollectionPlanNotFoundError("plan:missing"); }),
        });
        await expect(controller.rotateCollectionPlanWebhookEntry("plan:missing")).rejects.toBeInstanceOf(NotFoundException);
    });
});

describe("SourcesController source run gating & workflow conflicts", () => {
    const sourceFixture = (enabled: boolean) => ({
        id: "source-1", name: "Fixture", sourceDefinitionRef: "source.fixture-rss@1", operationId: "fetch",
        connectorId: "fixture-rss", kind: "fixture-rss", config: {}, enabled, revisionId: "source-1:1",
        createdAt: "2026-08-08T00:00:00.000Z", updatedAt: "2026-08-08T00:00:00.000Z", lastRunAt: null, lastError: null,
    });

    it("rejects a manual run for a disabled source", async () => {
        const workflowControl = { enqueue: vi.fn() };
        const controller = makeController({ getSource: vi.fn().mockResolvedValue(sourceFixture(false)) }, { workflowControl });
        const error = await controller.runSource("source-1").catch((v) => v);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getResponse()).toMatchObject({ code: "conflict", retryable: false });
        expect(workflowControl.enqueue).not.toHaveBeenCalled();
    });

    it("rejects an oversized idempotency key before queueing a run", async () => {
        const workflowControl = { enqueue: vi.fn() };
        const controller = makeController({ getSource: vi.fn().mockResolvedValue(sourceFixture(true)) }, { workflowControl });
        const error = await controller.runSource("source-1", "k".repeat(301)).catch((v) => v);
        expect(error).toBeInstanceOf(BadRequestException);
        expect(error.getResponse()).toMatchObject({ code: "validation_failed" });
        expect(workflowControl.enqueue).not.toHaveBeenCalled();
    });

    it("maps an idempotency identity conflict to HTTP 409", async () => {
        const workflowControl = {
            enqueue: vi.fn().mockRejectedValue(new WorkflowHostConflictError("Idempotency key already belongs to another source run.")),
        };
        const controller = makeController({ getSource: vi.fn().mockResolvedValue(sourceFixture(true)) }, { workflowControl });
        const error = await controller.runSource("source-1", "run-key").catch((v) => v);
        expect(error).toBeInstanceOf(ConflictException);
        expect(error.getStatus()).toBe(409);
        expect(error.getResponse()).toMatchObject({ code: "conflict", retryable: false });
    });

    it("bridges a queued workflow Run to the request logger", async () => {
        const logger = { info: vi.fn() };
        const workflowControl = {
            enqueue: vi.fn().mockResolvedValue({
                runId: "run-1",
                idempotencyKey: "run-1",
                definition: { key: "cosmos.ingest", version: "1", manifestHash: "builtin:cosmos.ingest@1:source-snapshot-v3" },
                inputSnapshot: {},
                productRun: { status: "queued", sourceId: "source-1", triggerKind: "manual" },
                status: "queued",
                resumeRequired: false,
                createdAt: "2026-08-08T00:00:00.000Z",
                updatedAt: "2026-08-08T00:00:00.000Z",
                startedAt: null,
                finishedAt: null,
            }),
        };
        const controller = makeController({
            getSource: vi.fn().mockResolvedValue(sourceFixture(true)),
        }, { workflowControl, logger });
        await controller.runSource("source-1", "run-1");
        expect(workflowControl.enqueue).toHaveBeenCalledWith({
            sourceId: "source-1",
            triggerKind: "manual",
            idempotencyKey: "run-1",
        });
        expect(logger.info).toHaveBeenCalledWith("workflow.run.queued", {
            runId: "run-1", sourceId: "source-1", triggerKind: "manual", status: "queued",
        });
    });
});

describe("SourcesController removal, projection and probes", () => {
    const sourceFixture = {
        id: "source-1", name: "Fixture", sourceDefinitionRef: "source.rss@1", operationId: "fetch",
        connectorId: "rss", kind: "rss", config: { feedUrl: "https://example.test/feed.xml" }, enabled: false,
        revisionId: "source-1:3", createdAt: "2026-08-08T00:00:00.000Z", updatedAt: "2026-08-08T00:00:00.000Z",
        lastRunAt: null, lastError: null,
    };

    it("passes removal with idempotency key, rejects missing key and maps 404", async () => {
        const repo = { deleteSource: vi.fn().mockResolvedValue(sourceFixture) };
        const controller = makeController(repo);
        const removed = await controller.deleteSource("source-1", { baseRevisionId: "source-1:2", actor: "user", reason: "不再关注" } as never, "removal-1");
        expect(repo.deleteSource).toHaveBeenCalledWith({
            sourceId: "source-1", baseRevisionId: "source-1:2", idempotencyKey: "removal-1", actor: "user", reason: "不再关注",
        });
        expect(removed).toMatchObject({ id: "source-1", revisionId: "source-1:3" });

        const missingKeyRepo = { deleteSource: vi.fn() };
        const missingKeyErr = await makeController(missingKeyRepo).deleteSource("source-1", { baseRevisionId: "source-1:2" } as never, undefined).catch((v) => v);
        expect(missingKeyErr).toBeInstanceOf(BadRequestException);
        expect(missingKeyRepo.deleteSource).not.toHaveBeenCalled();

        const notFoundErr = await makeController({
            deleteSource: vi.fn().mockRejectedValue(new SourceNotFoundError("source-404")),
        }).deleteSource("source-404", { baseRevisionId: "source-404:1" } as never, "removal-2").catch((v) => v);
        expect(notFoundErr).toBeInstanceOf(NotFoundException);
    });

    it("projects the plan's media policy and plan identity into the public source", async () => {
        const media = { images: "metadata_only", maxFileBytes: 2 * 1024 * 1024 } as const;
        const base = { ...sourceFixture, enabled: true, mediaPolicy: media, revisionId: "source-1:1", planId: "plan:source-1", planRevisionId: "plan:source-1:1", connectionId: null, scheduleIntervalMs: null };
        const controller = makeController({
            getSource: vi.fn().mockResolvedValue(base),
            updateSource: vi.fn().mockResolvedValue({ ...base, name: "Fixture renamed", revisionId: "source-1:2" }),
        }, { sourceProbe: { validate: vi.fn() } });
        const updated = await controller.updateSource("source-1", { baseRevisionId: "source-1:1", name: "Fixture renamed" } as never);
        expect(updated.config).toEqual({ feedUrl: "https://example.test/feed.xml" });
        expect(updated.mediaPolicy).toEqual(media);
        expect(updated.planId).toBe("plan:source-1");
        expect(updated.planRevisionId).toBe("plan:source-1:1");
    });

    it("queues source probe and validates source config probes synchronously", async () => {
        const logger = { info: vi.fn() };
        const probeRepo = {
            getSource: vi.fn().mockResolvedValue({ ...sourceFixture, enabled: true, connectorId: "aihot", kind: "aihot", sourceDefinitionRef: "source.aihot@1", config: {} }),
            createProbeJob: vi.fn().mockResolvedValue({ id: "job-1", kind: "source-probe", sourceId: "source-1", runId: null, status: "queued" }),
        };
        const result = await makeController(probeRepo, { logger }).testSource("source-1", "probe-1");
        expect(result).toMatchObject({ id: "job-1", kind: "source-probe", status: "queued" });
        expect(logger.info).toHaveBeenCalledWith("job.queued", { jobId: "job-1", sourceId: "source-1", kind: "source-probe", status: "queued" });

        const probeCommand = { sourceDefinitionRef: "source.rss@1", operationId: "fetch", config: { feedUrl: "https://example.test/feed.xml" } };
        const probeJob = { id: "probe-job-1", kind: "source-config-probe", sourceId: null, runId: null, status: "queued", attempts: 0, maxAttempts: 3, errorCode: null, error: null, createdAt: "2026-08-24T00:00:00.000Z", updatedAt: "2026-08-24T00:00:00.000Z", result: null };
        const createConfigProbeJob = vi.fn().mockResolvedValue(probeJob);
        const validate = vi.fn();
        const cfgController = makeController({ createConfigProbeJob }, { sourceProbe: { validate } });
        await expect(cfgController.createSourceConfigProbe(probeCommand as never, "probe-key-1")).resolves.toBe(probeJob);
        expect(validate).toHaveBeenCalledWith(probeCommand);

        await cfgController.createSourceConfigProbe(probeCommand as never);
        expect((createConfigProbeJob.mock.calls[1]![0] as { idempotencyKey?: string }).idempotencyKey).toMatch(/^config-probe:/);

        const badRefErr = await makeController({ createConfigProbeJob: vi.fn() }, { sourceProbe: { validate: vi.fn() } })
            .createSourceConfigProbe({ ...probeCommand, sourceDefinitionRef: "source.rss@latest" } as never).catch((v) => v);
        expect(badRefErr).toBeInstanceOf(BadRequestException);

        const validatorErr = await makeController({ createConfigProbeJob: vi.fn() }, { sourceProbe: { validate: () => { throw new Error("Source definition is not available"); } } })
            .createSourceConfigProbe(probeCommand as never).catch((v) => v);
        expect(validatorErr).toBeInstanceOf(BadRequestException);

        const keyBudgetErr = await makeController({ createConfigProbeJob: vi.fn() }, { sourceProbe: { validate: vi.fn() } })
            .createSourceConfigProbe(probeCommand as never, "x".repeat(301)).catch((v) => v);
        expect(keyBudgetErr).toBeInstanceOf(BadRequestException);
        expect(keyBudgetErr.getResponse()).toMatchObject({ message: "Idempotency-Key must be 1-300 characters." });

        const repoErr = await makeController({ createConfigProbeJob: vi.fn().mockRejectedValue(new Error("DB down")) }, { sourceProbe: { validate: vi.fn() } })
            .createSourceConfigProbe(probeCommand as never).catch((v) => v);
        expect(repoErr).toBeInstanceOf(InternalServerErrorException);

        const readController = makeController({
            getJob: vi.fn().mockResolvedValueOnce(probeJob).mockResolvedValueOnce({ ...probeJob, kind: "source-probe" }).mockResolvedValueOnce(null),
        });
        await expect(readController.sourceConfigProbe("probe-job-1")).resolves.toBe(probeJob);
        await expect(readController.sourceConfigProbe("other-job")).rejects.toThrow(NotFoundException);
        await expect(readController.sourceConfigProbe("missing-job")).rejects.toThrow(NotFoundException);
    });
});
