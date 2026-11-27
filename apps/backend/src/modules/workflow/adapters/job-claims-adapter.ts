import { randomUUID } from "node:crypto";
import type { RunSnapshot } from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { JobLease } from "../../../shared/primitives/index.js";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { WorkflowAttemptSnapshot } from "../../../shared/primitives/index.js";
import { requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { DomainEventWriterPort } from "../ports/domain-event-writer.port.js";
import {
    assertJobLease,
    projectWorkflowAttempts,
    readPayloadSourceId,
    toRunSnapshot,
} from "./domain-event-writer.js";
import { storyAgentPublicFailure } from "./workflow-public-projection.js";

export class PrismaJobClaimsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly logger?: LoggerPort,
    ) {}

    async listWorkflowAttempts(jobId: string): Promise<readonly WorkflowAttemptSnapshot[]> {
        const normalizedJobId = jobId.trim();
        if (!normalizedJobId) return [];
        const [job, events] = await Promise.all([
            this.prisma.job.findUnique({
                where: { id: normalizedJobId },
                select: { status: true, attempts: true, errorCode: true, workflowRun: { select: { definitionKey: true } } },
            }),
            this.prisma.domainEvent.findMany({
                where: { aggregateType: "WorkflowActivityJob", aggregateId: normalizedJobId },
                orderBy: { sequence: "asc" },
                take: 1_000,
            }),
        ]);
        if (!job || !job.workflowRun) return [];
        const attempts = projectWorkflowAttempts(normalizedJobId, events);
        if (job.workflowRun.definitionKey !== "cosmos.story-agent") return attempts;
        return attempts.map((attempt) => {
            if (attempt.status === "cancelled") return { ...attempt, error: null };
            if (!attempt.error) return attempt;
            const failure = storyAgentPublicFailure(attempt.number === job.attempts ? job.errorCode : null);
            return { ...attempt, error: { ...attempt.error, code: failure.errorCode, message: failure.message } };
        });
    }

    async getWorkflowAttempt(attemptId: string): Promise<WorkflowAttemptSnapshot | null> {
        const marker = ":attempt:";
        const markerIndex = attemptId.lastIndexOf(marker);
        if (markerIndex <= 0) return null;
        const jobId = attemptId.slice(0, markerIndex);
        const number = Number.parseInt(attemptId.slice(markerIndex + marker.length), 10);
        if (!Number.isSafeInteger(number) || number <= 0) return null;
        const attempt = (await this.listWorkflowAttempts(jobId)).find((item) => item.number === number);
        return attempt ?? null;
    }

    async claimNextJob(input: {
        owner: string;
        leaseMs: number;
        acceptedKinds: readonly string[];
    }) {
        if (input.acceptedKinds.length === 0) {
            return null;
        }
        const now = new Date();
        try {
            return await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                const candidate = await db.job.findFirst({
                    where: {
                        kind: { in: [...input.acceptedKinds] },
                        OR: [
                            {
                                status: { in: ["queued", "retry_wait"] },
                                OR: [
                                    { nextAttemptAt: null },
                                    { nextAttemptAt: { lte: now } },
                                ],
                            },
                            {
                                status: "leased",
                                leaseExpiresAt: { lte: now },
                            },
                        ],
                    },
                    orderBy: { createdAt: "asc" },
                });
                if (!candidate) {
                    return null;
                }

                if (candidate.attempts >= candidate.maxAttempts) {
                    const sourceId = readPayloadSourceId(candidate.payloadJson);
                    await db.job.update({
                        where: { id: candidate.id },
                        data: {
                            status: "failed_terminal",
                            errorMessage: "Job exceeded its maximum attempts.",
                            leaseOwner: null,
                            leaseToken: null,
                            leaseExpiresAt: null,
                        },
                    });
                    if (candidate.runId) {
                        await db.run.update({
                            where: { id: candidate.runId },
                            data: {
                                status: "failed",
                                finishedAt: now,
                                errorMessage: "Job exceeded its maximum attempts.",
                            },
                        });
                    }
                    await this.domainEvents.append(tx, {
                        type: "job.failed_terminal.v1",
                        aggregateType: "Job",
                        aggregateId: candidate.id,
                        runId: candidate.runId,
                        payload: {
                            jobId: candidate.id,
                            runId: candidate.runId,
                            reason: "max_attempts",
                        },
                    });
                    this.logger?.error("job.failed_terminal", {
                        jobId: candidate.id,
                        runId: candidate.runId,
                        ...(sourceId ? { sourceId } : {}),
                        attempts: candidate.attempts,
                        maxAttempts: candidate.maxAttempts,
                        errorCode: "max_attempts",
                    });
                    return null;
                }

                const leaseToken = randomUUID();
                const leaseGuard = candidate.status === "leased"
                    ? {
                        leaseToken: candidate.leaseToken,
                        leaseExpiresAt: candidate.leaseExpiresAt,
                    }
                    : {};
                const updated = await db.job.updateMany({
                    where: {
                        id: candidate.id,
                        status: candidate.status,
                        ...leaseGuard,
                    },
                    data: {
                        status: "leased",
                        attempts: { increment: 1 },
                        leaseOwner: input.owner,
                        leaseToken,
                        leaseExpiresAt: new Date(now.getTime() + input.leaseMs),
                        nextAttemptAt: null,
                    },
                });
                if (updated.count !== 1) {
                    const sourceId = readPayloadSourceId(candidate.payloadJson);
                    this.logger?.debug("job.claim_rejected", {
                        jobId: candidate.id,
                        ...(candidate.runId ? { runId: candidate.runId } : {}),
                        ...(sourceId ? { sourceId } : {}),
                        owner: input.owner,
                        status: candidate.status,
                        reason: "lease_competition",
                    });
                    return null;
                }
                await this.domainEvents.append(tx, {
                    type: "job.leased.v1",
                    aggregateType: "Job",
                    aggregateId: candidate.id,
                    runId: candidate.runId,
                    payload: {
                        jobId: candidate.id,
                        runId: candidate.runId,
                        owner: input.owner,
                        attempts: candidate.attempts + 1,
                    },
                });
                return {
                    id: candidate.id,
                    runId: candidate.runId,
                    kind: candidate.kind,
                    leaseToken,
                    attempts: candidate.attempts + 1,
                    maxAttempts: candidate.maxAttempts,
                    payload: candidate.payloadJson
                        ? JSON.parse(candidate.payloadJson) as unknown
                        : null,
                };
            });
        } catch (error) {
            this.logger?.error("storage.job.claim.failed", { owner: input.owner }, error);
            throw error;
        }
    }

    async renewJobLease(input: {
        jobId: string;
        leaseToken: string;
        leaseMs: number;
    }): Promise<boolean> {
        try {
            const result = await this.prisma.job.updateMany({
                where: {
                    id: input.jobId,
                    leaseToken: input.leaseToken,
                    status: "leased",
                },
                data: {
                    leaseExpiresAt: new Date(Date.now() + input.leaseMs),
                },
            });
            return result.count === 1;
        } catch (error) {
            this.logger?.error("storage.job.lease_renew.failed", { jobId: input.jobId }, error);
            throw error;
        }
    }

    async completeJob(input: {
        jobId: string;
        leaseToken: string;
        status: "succeeded" | "retry_wait" | "failed_terminal";
        error?: string | null;
        errorCode?: string | null;
        result?: unknown;
        retryDelayMs?: number;
    }): Promise<boolean> {
        try {
            return await this.uow.run(async (tx) => {
                const db = requirePrismaTx(tx);
                const job = await db.job.findFirst({
                    where: {
                        id: input.jobId,
                        leaseToken: input.leaseToken,
                        status: "leased",
                    },
                });
                if (!job) {
                    return false;
                }
                await db.job.update({
                    where: { id: input.jobId },
                    data: {
                        status: input.status,
                        errorMessage: input.error ?? null,
                        errorCode: input.errorCode ?? null,
                        resultJson: input.result === undefined
                            ? undefined
                            : JSON.stringify(input.result),
                        leaseExpiresAt: null,
                        leaseOwner: null,
                        leaseToken: null,
                        nextAttemptAt: input.status === "retry_wait"
                            ? new Date(Date.now() + (input.retryDelayMs ?? 30_000))
                            : null,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: `job.${input.status}.v1`,
                    aggregateType: "Job",
                    aggregateId: input.jobId,
                    runId: job.runId,
                    payload: {
                        jobId: input.jobId,
                        runId: job.runId,
                        status: input.status,
                        error: input.error ?? null,
                        errorCode: input.errorCode ?? null,
                        result: input.result ?? null,
                    },
                });
                return true;
            });
        } catch (error) {
            this.logger?.error("storage.job.complete.failed", {
                jobId: input.jobId,
                status: input.status,
                errorCode: input.errorCode ?? null,
            }, error);
            throw error;
        }
    }

    async resetRunForRetry(input: {
        runId: string;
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
                        status: "queued",
                        startedAt: null,
                        finishedAt: null,
                        errorMessage: input.error ?? null,
                    },
                });
                await db.step.updateMany({
                    where: { runId: input.runId },
                    data: {
                        status: "queued",
                        startedAt: null,
                        finishedAt: null,
                        errorMessage: input.error ?? null,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "run.retry_wait.v1",
                    aggregateType: "Run",
                    aggregateId: input.runId,
                    runId: input.runId,
                    payload: {
                        runId: input.runId,
                        error: input.error ?? null,
                        at: now.toISOString(),
                    },
                });
                return updated;
            });
        } catch (error) {
            this.logger?.error("storage.run.retry_reset.failed", {
                runId: input.runId,
                ...(input.lease ? { jobId: input.lease.jobId } : {}),
            }, error);
            throw error;
        }
        return toRunSnapshot(run);
    }

    async touchWorkerHeartbeat(input: {
        instanceId: string;
        status: "starting" | "ready" | "stopped";
        version: string;
    }): Promise<void> {
        try {
            await this.prisma.workerHeartbeat.upsert({
                where: { instanceId: input.instanceId },
                create: {
                    instanceId: input.instanceId,
                    status: input.status,
                    version: input.version,
                    lastSeenAt: new Date(),
                    stoppedAt: input.status === "stopped" ? new Date() : null,
                },
                update: {
                    status: input.status,
                    version: input.version,
                    lastSeenAt: new Date(),
                    stoppedAt: input.status === "stopped" ? new Date() : null,
                },
            });
        } catch (error) {
            this.logger?.error("storage.worker_heartbeat.failed", {
                instanceId: input.instanceId,
                status: input.status,
            }, error);
            throw error;
        }
    }
}
