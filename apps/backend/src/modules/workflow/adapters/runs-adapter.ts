import { randomUUID } from "node:crypto";
import type { JobSnapshot, SourceConfigProbeCommand } from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { PrismaClient } from "@prisma/client";
import { requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { DomainEventWriterPort } from "../ports/domain-event-writer.port.js";
import { toJobSnapshot } from "./domain-event-writer.js";

export class PrismaRunsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly logger?: LoggerPort,
    ) {}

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
            where: { workflowRunId: runId },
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
