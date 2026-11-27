import { randomUUID } from "node:crypto";
import type { IngestTriggerKind, JobSnapshot, RunSnapshot, SourceConfigProbeCommand } from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { JobLease } from "../../../shared/primitives/index.js";
import type { Prisma, PrismaClient } from "@prisma/client";
import { requirePrismaTx, type TransactionContext, type UnitOfWork } from "../../../shared/storage/index.js";
import type { DomainEventWriterPort } from "../ports/domain-event-writer.port.js";
import {
    assertJobLease,
    resolvePlanId,
    toJobSnapshot,
    toRunSnapshot,
} from "./domain-event-writer.js";

export class PrismaRunsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly logger?: LoggerPort,
    ) {}

    async getRun(runId: string): Promise<RunSnapshot | null> {
        const run = await this.prisma.run.findUnique({ where: { id: runId } });
        return run ? toRunSnapshot(run) : null;
    }

    async createRun(input: {
        sourceId: string;
        triggerKind: IngestTriggerKind;
    }): Promise<RunSnapshot> {
        const now = new Date();
        try {
            const run = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                const created = await db.run.create({
                    data: {
                        sourceInstanceId: input.sourceId,
                        planId: await resolvePlanId(db, input.sourceId),
                        triggerKind: input.triggerKind,
                        status: "running",
                        startedAt: now,
                    },
                });
                const step = await db.step.create({
                    data: {
                        runId: created.id,
                        position: 0,
                        kind: "ingest",
                        status: "running",
                        startedAt: now,
                    },
                });
                await db.job.create({
                    data: {
                        runId: created.id,
                        stepId: step.id,
                        kind: "source-ingest",
                        status: "leased",
                        payloadJson: JSON.stringify({ sourceId: input.sourceId }),
                        idempotencyKey: `run:${created.id}:ingest`,
                        attempts: 1,
                        leaseOwner: "synchronous-ingest",
                        leaseToken: randomUUID(),
                        leaseExpiresAt: new Date(now.getTime() + 5 * 60_000),
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "run.queued.v1",
                    aggregateType: "Run",
                    aggregateId: created.id,
                    runId: created.id,
                    payload: { runId: created.id, sourceId: input.sourceId },
                });
                return created;
            });
            return toRunSnapshot(run);
        } catch (error) {
            this.logger?.error("storage.run.create.failed", {
                sourceId: input.sourceId,
                triggerKind: input.triggerKind,
            }, error);
            throw error;
        }
    }

    async createQueuedRun(input: {
        sourceId: string;
        triggerKind: IngestTriggerKind;
        idempotencyKey?: string;
    }): Promise<RunSnapshot> {
        try {
            const run = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (input.idempotencyKey) {
                    const existingJob = await db.job.findUnique({
                        where: { idempotencyKey: input.idempotencyKey },
                        include: { run: true },
                    });
                    if (existingJob?.run) {
                        return existingJob.run;
                    }
                }
                const created = await db.run.create({
                    data: {
                        sourceInstanceId: input.sourceId,
                        planId: await resolvePlanId(db, input.sourceId),
                        triggerKind: input.triggerKind,
                        status: "queued",
                    },
                });
                const step = await db.step.create({
                    data: {
                        runId: created.id,
                        position: 0,
                        kind: "ingest",
                        status: "queued",
                    },
                });
                await db.job.create({
                    data: {
                        runId: created.id,
                        stepId: step.id,
                        kind: "source-ingest",
                        status: "queued",
                        payloadJson: JSON.stringify({ sourceId: input.sourceId }),
                        idempotencyKey: input.idempotencyKey ?? `run:${created.id}:ingest`,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "run.queued.v1",
                    aggregateType: "Run",
                    aggregateId: created.id,
                    runId: created.id,
                    payload: { runId: created.id, sourceId: input.sourceId },
                });
                return created;
            });
            return toRunSnapshot(run);
        } catch (error) {
            this.logger?.error("storage.run.queue.failed", {
                sourceId: input.sourceId,
                triggerKind: input.triggerKind,
            }, error);
            throw error;
        }
    }

    async createProbeJob(input: {
        sourceId: string;
        idempotencyKey?: string;
    }): Promise<JobSnapshot> {
        try {
            const job = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (input.idempotencyKey) {
                    const existing = await db.job.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
                    if (existing) return existing;
                }
                const created = await db.job.create({
                    data: {
                        kind: "source-probe",
                        status: "queued",
                        payloadJson: JSON.stringify({ sourceId: input.sourceId }),
                        idempotencyKey: input.idempotencyKey ?? `probe:${input.sourceId}:${randomUUID()}`,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "job.queued.v1",
                    aggregateType: "Job",
                    aggregateId: created.id,
                    payload: { jobId: created.id, kind: created.kind, sourceId: input.sourceId },
                });
                return created;
            });
            return toJobSnapshot(job);
        } catch (error) {
            this.logger?.error("storage.job.queue.failed", { sourceId: input.sourceId, kind: "source-probe" }, error);
            throw error;
        }
    }

    async createConfigProbeJob(input: {
        command: SourceConfigProbeCommand;
        idempotencyKey?: string;
    }): Promise<JobSnapshot> {
        try {
            const job = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (input.idempotencyKey) {
                    const existing = await db.job.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
                    if (existing) return existing;
                }
                const created = await db.job.create({
                    data: {
                        kind: "source-config-probe",
                        status: "queued",
                        payloadJson: JSON.stringify({ configProbe: input.command }),
                        idempotencyKey: input.idempotencyKey ?? `config-probe:${randomUUID()}`,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "job.queued.v1",
                    aggregateType: "Job",
                    aggregateId: created.id,
                    payload: { jobId: created.id, kind: created.kind, sourceId: null },
                });
                return created;
            });
            return toJobSnapshot(job);
        } catch (error) {
            this.logger?.error("storage.job.queue.failed", { kind: "source-config-probe" }, error);
            throw error;
        }
    }

    async createConnectionProbeJob(input: {
        connectionId: string;
        idempotencyKey?: string;
    }): Promise<JobSnapshot> {
        try {
            const job = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (input.idempotencyKey) {
                    const existing = await db.job.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
                    if (existing) return existing;
                }
                const created = await db.job.create({
                    data: {
                        kind: "connection-probe",
                        status: "queued",
                        payloadJson: JSON.stringify({ connectionId: input.connectionId }),
                        idempotencyKey: input.idempotencyKey ?? `connection-probe:${randomUUID()}`,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "job.queued.v1",
                    aggregateType: "Job",
                    aggregateId: created.id,
                    payload: { jobId: created.id, kind: created.kind, sourceId: null },
                });
                return created;
            });
            return toJobSnapshot(job);
        } catch (error) {
            this.logger?.error("storage.job.queue.failed", { kind: "connection-probe" }, error);
            throw error;
        }
    }

    async startRun(runId: string, lease?: JobLease): Promise<RunSnapshot> {
        const now = new Date();
        let run: Prisma.RunGetPayload<{}>;
        try {
            run = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (lease) {
                    await assertJobLease(db, runId, lease);
                }
                const updated = await db.run.update({
                    where: { id: runId },
                    data: { status: "running", startedAt: now, finishedAt: null },
                });
                await db.step.updateMany({
                    where: { runId },
                    data: {
                        status: "running",
                        attempts: { increment: 1 },
                        startedAt: now,
                        finishedAt: null,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "run.started.v1",
                    aggregateType: "Run",
                    aggregateId: runId,
                    runId,
                    payload: { runId },
                });
                return updated;
            });
        } catch (error) {
            this.logger?.error("storage.run.start.failed", {
                runId,
                ...(lease ? { jobId: lease.jobId } : {}),
            }, error);
            throw error;
        }
        return toRunSnapshot(run);
    }

    /** 原 media.ts#59 completeRun：归属 workflow（写 Run/Step/Job/DomainEvent）。 */
    async completeRun(input: {
        runId: string;
        status: "succeeded" | "failed" | "cancelled";
        error?: string | null;
        lease?: JobLease;
    }): Promise<RunSnapshot> {
        const now = new Date();
        let run: Prisma.RunGetPayload<{}>;
        try {
            run = await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                if (input.lease) {
                    await assertJobLease(db, input.runId, input.lease);
                }
                const updated = await db.run.update({
                    where: { id: input.runId },
                    data: {
                        status: input.status,
                        finishedAt: now,
                        errorMessage: input.error ?? null,
                    },
                });
                await db.step.updateMany({
                    where: { runId: input.runId },
                    data: {
                        status: input.status,
                        finishedAt: now,
                        errorMessage: input.error ?? null,
                    },
                });
                if (!input.lease) {
                    await db.job.updateMany({
                        where: { runId: input.runId },
                        data: {
                            status: input.status === "succeeded"
                                ? "succeeded"
                                : input.status === "cancelled"
                                    ? "cancelled"
                                    : "failed_terminal",
                            leaseExpiresAt: null,
                            leaseOwner: null,
                            leaseToken: null,
                        },
                    });
                }
                await this.domainEvents.append(tx, {
                    type: `run.${input.status}.v1`,
                    aggregateType: "Run",
                    aggregateId: input.runId,
                    runId: input.runId,
                    payload: {
                        runId: input.runId,
                        status: input.status,
                        error: input.error ?? null,
                    },
                });
                return updated;
            });
        } catch (error) {
            this.logger?.error("storage.run.complete.failed", {
                runId: input.runId,
                status: input.status,
                ...(input.lease ? { jobId: input.lease.jobId } : {}),
            }, error);
            throw error;
        }
        return toRunSnapshot(run);
    }

    async incrementRunIngestCounters(
        tx: TransactionContext,
        input: { runId: string; createdEntry: boolean; revisedEntry: boolean },
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        await db.run.update({
            where: { id: input.runId },
            data: {
                itemCount: { increment: 1 },
                createdEntryCount: input.createdEntry ? { increment: 1 } : undefined,
                revisedEntryCount: input.revisedEntry ? { increment: 1 } : undefined,
            },
        });
    }

    async getJob(jobId: string): Promise<JobSnapshot | null> {
        const job = await this.prisma.job.findUnique({
            where: { id: jobId },
            include: { workflowRun: { select: { definitionKey: true } } },
        });
        return job ? toJobSnapshot(
            job,
            job.workflowRun?.definitionKey === "cosmos.story-agent",
            job.kind === "workflow-activity" && job.workflowRun === null,
        ) : null;
    }

    async listRunJobs(runId: string): Promise<readonly JobSnapshot[]> {
        const jobs = await this.prisma.job.findMany({
            where: { OR: [{ runId }, { workflowRunId: runId }] },
            orderBy: { createdAt: "asc" },
            include: { workflowRun: { select: { definitionKey: true } } },
        });
        return jobs.map((job) => toJobSnapshot(
            job,
            job.workflowRun?.definitionKey === "cosmos.story-agent",
            job.kind === "workflow-activity" && job.workflowRun === null,
        ));
    }
}
