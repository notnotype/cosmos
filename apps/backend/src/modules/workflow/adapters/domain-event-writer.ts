import { randomUUID } from "node:crypto";
import { jobKindSchema, type IngestTriggerKind, type JobSnapshot, type RunSnapshot } from "@cosmos/api-views";
import type { JobLease } from "../../../shared/primitives/index.js";
import type { Prisma } from "@prisma/client";
import type { WorkflowAttemptSnapshot } from "../../../shared/primitives/index.js";
import { isUniqueConstraintError, parseJson, requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import type { HostActionExecutionFence } from "../application/action.js";
import type { DomainEventInput, DomainEventWriterPort } from "../ports/domain-event-writer.port.js";
import {
    projectOrphanWorkflowActivityFailure,
    projectStoryAgentJobFailure,
} from "./workflow-public-projection.js";

export async function appendDomainEventRaw(
    tx: Prisma.TransactionClient,
    input: DomainEventInput,
): Promise<void> {
    const data = {
        eventId: randomUUID(),
        type: input.type,
        version: "v1",
        payloadJson: JSON.stringify(input.payload),
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        runId: input.runId ?? null,
        workflowRunId: input.workflowRunId ?? null,
        idempotencyKey: input.idempotencyKey ?? null,
    };
    if (input.workflowRunId && input.idempotencyKey) {
        const existing = await tx.domainEvent.findFirst({
            where: {
                workflowRunId: input.workflowRunId,
                idempotencyKey: input.idempotencyKey,
            },
        });
        if (existing) {
            if (
                existing.type !== data.type
                || existing.version !== data.version
                || existing.payloadJson !== data.payloadJson
            ) {
                throw new Error(`Workflow domain event ${input.idempotencyKey} conflicts with existing payload.`);
            }
            return;
        }
    }
    try {
        await tx.domainEvent.create({ data });
    } catch (error) {
        if (!isUniqueConstraintError(error) || !input.workflowRunId || !input.idempotencyKey) {
            throw error;
        }
        const winner = await tx.domainEvent.findFirst({
            where: {
                workflowRunId: input.workflowRunId,
                idempotencyKey: input.idempotencyKey,
            },
        });
        if (!winner) throw error;
        if (
            winner.type !== data.type
            || winner.version !== data.version
            || winner.payloadJson !== data.payloadJson
        ) {
            throw new Error(`Workflow domain event ${input.idempotencyKey} conflicts with existing payload.`);
        }
    }
}

export class PrismaDomainEventWriter implements DomainEventWriterPort {
    async append(tx: TransactionContext, input: DomainEventInput): Promise<void> {
        await appendDomainEventRaw(requirePrismaTx(tx), input);
    }

    async findByIdempotencyKey(
        tx: TransactionContext,
        workflowRunId: string,
        idempotencyKey: string,
    ): Promise<{ type: string; payloadJson: string } | null> {
        const client = requirePrismaTx(tx);
        const existing = await client.domainEvent.findFirst({
            where: { workflowRunId, idempotencyKey },
            select: { type: true, payloadJson: true },
        });
        return existing ?? null;
    }
}

export async function assertJobLease(
    tx: Prisma.TransactionClient,
    runId: string,
    lease: JobLease,
): Promise<void> {
    const job = await tx.job.findFirst({
        where: {
            id: lease.jobId,
            runId,
            leaseToken: lease.leaseToken,
            status: "leased",
        },
    });
    if (!job) {
        throw new Error("Job lease lost.");
    }
}

export async function assertJobLeaseInTx(
    tx: TransactionContext,
    runId: string,
    lease: JobLease,
): Promise<void> {
    await assertJobLease(requirePrismaTx(tx), runId, lease);
}

export async function assertWorkflowActionFence(
    tx: Prisma.TransactionClient,
    fence: HostActionExecutionFence,
    workflowRunId: string,
): Promise<void> {
    if (fence.workflowRunId !== workflowRunId) {
        throw new Error("Workflow action fence Run identity mismatch.");
    }
    const now = new Date();
    const run = await tx.workflowRun.findFirst({
        where: {
            id: workflowRunId,
            runLeaseToken: fence.runLeaseToken,
            runLeaseExpiresAt: { gt: now },
            status: { notIn: ["completed", "failed", "cancelled"] },
        },
    });
    if (!run || run.kernelRevision !== fence.kernelRevision) {
        throw new Error("Workflow Run fence lost or Kernel revision changed.");
    }
    const job = await tx.job.findFirst({
        where: {
            id: fence.jobId,
            workflowRunId,
            kind: "workflow-activity",
            status: "leased",
            attempts: fence.attempt,
            leaseToken: fence.jobLeaseToken,
            leaseExpiresAt: { gt: now },
        },
    });
    if (!job) {
        throw new Error("Workflow Activity Job fence lost.");
    }
    const payload = parseJson<Record<string, unknown>>(job.payloadJson);
    const activity = payload?.activity;
    const activityRecord = typeof activity === "object"
        && activity !== null
        && !Array.isArray(activity)
        ? activity as Record<string, unknown>
        : null;
    if (!activityRecord
        || activityRecord.key !== fence.activity.key
        || activityRecord.path !== fence.activity.path
        || activityRecord.seq !== fence.activity.seq
        || activityRecord.kind !== fence.activity.kind
        || activityRecord.fingerprint !== fence.activity.fingerprint) {
        throw new Error("Workflow Activity identity changed under fence.");
    }
}

export async function assertWorkflowActionFenceInTx(
    tx: TransactionContext,
    fence: HostActionExecutionFence,
    workflowRunId: string,
): Promise<void> {
    await assertWorkflowActionFence(requirePrismaTx(tx), fence, workflowRunId);
}

export function projectWorkflowAttempts(
    jobId: string,
    events: readonly {
        type: string;
        payloadJson: string;
        occurredAt: Date;
    }[],
): readonly WorkflowAttemptSnapshot[] {
    const attempts = new Map<number, WorkflowAttemptSnapshot>();
    for (const event of events) {
        const prefix = "workflow.activity.";
        const suffix = ".v1";
        if (!event.type.startsWith(prefix) || !event.type.endsWith(suffix)) continue;
        const status = event.type.slice(prefix.length, -suffix.length);
        const payload = parseJson<{
            attempt?: unknown;
            owner?: unknown;
            leaseExpiresAt?: unknown;
            error?: unknown;
        }>(event.payloadJson);
        const number = payload?.attempt;
        if (!Number.isSafeInteger(number) || (number as number) <= 0) continue;
        const attemptNumber = number as number;
        const occurredAt = event.occurredAt.toISOString();
        const owner = typeof payload?.owner === "string" && payload.owner.length > 0
            ? payload.owner
            : "unknown";
        const leaseExpiresAt = typeof payload?.leaseExpiresAt === "string"
            ? payload.leaseExpiresAt
            : occurredAt;
        let projection = attempts.get(attemptNumber);
        if (!projection) {
            projection = {
                id: `${jobId}:attempt:${attemptNumber}`,
                jobId,
                number: attemptNumber,
                workerId: owner,
                workerInstanceId: owner,
                ownerEpoch: 0,
                ownerSessionId: null,
                status: "leased",
                leaseAcquiredAt: occurredAt,
                leaseExpiresAt,
                lastHeartbeatAt: null,
                finishedAt: null,
                error: null,
            };
            attempts.set(attemptNumber, projection);
        }
        if (status === "leased") {
            projection.status = "leased";
            projection.workerId = owner;
            projection.workerInstanceId = owner;
            projection.leaseExpiresAt = leaseExpiresAt;
            projection.leaseAcquiredAt = occurredAt;
            projection.finishedAt = null;
        } else {
            projection.status = status === "succeeded"
                ? "succeeded"
                : status === "cancelled"
                    ? "cancelled"
                    : status === "released"
                        ? "lease_lost"
                        : "failed";
            projection.finishedAt = occurredAt;
            const error = typeof payload?.error === "string" ? payload.error : null;
            projection.error = error === null
                ? projection.error
                : {
                    kind: status === "retry_wait"
                        ? "retryable"
                        : status === "cancelled"
                            ? "aborted"
                            : status === "released"
                                ? "unknown"
                                : "terminal",
                    code: null,
                    message: error,
                    retryable: status === "retry_wait",
                    occurredAt,
                    detailsRef: null,
                };
        }
    }
    return [...attempts.values()].sort((left, right) => left.number - right.number);
}

export function readPayloadSourceId(payloadJson: string | null): string | null {
    if (!payloadJson) {
        return null;
    }
    try {
        const payload = JSON.parse(payloadJson) as { sourceId?: unknown };
        return typeof payload.sourceId === "string" && payload.sourceId
            ? payload.sourceId
            : null;
    } catch {
        return null;
    }
}

export async function resolvePlanId(
    tx: Prisma.TransactionClient,
    sourceId: string,
): Promise<string | null> {
    const plan = await tx.collectionPlan.findUnique({
        where: { sourceId },
        select: { id: true },
    });
    return plan?.id ?? null;
}

export function toRunSnapshot(run: Prisma.RunGetPayload<{}>): RunSnapshot {
    return {
        id: run.id,
        sourceId: run.sourceInstanceId,
        triggerKind: run.triggerKind as IngestTriggerKind,
        status: run.status as "queued" | "running" | "succeeded" | "failed" | "cancelled",
        createdAt: run.createdAt.toISOString(),
        startedAt: run.startedAt?.toISOString() ?? null,
        finishedAt: run.finishedAt?.toISOString() ?? null,
        itemCount: run.itemCount,
        createdEntryCount: run.createdEntryCount,
        revisedEntryCount: run.revisedEntryCount,
        error: run.errorMessage,
    };
}

export function toJobSnapshot(
    job: Prisma.JobGetPayload<{}>,
    isStoryAgent = false,
    isOrphanActivity = false,
): JobSnapshot {
    const payload = job.payloadJson
        ? JSON.parse(job.payloadJson) as { sourceId?: unknown }
        : null;
    const sourceId = typeof payload?.sourceId === "string"
        ? payload.sourceId
        : null;
    const safeFailure = isStoryAgent
        ? projectStoryAgentJobFailure({ status: job.status, errorCode: job.errorCode, error: job.errorMessage })
        : isOrphanActivity ? projectOrphanWorkflowActivityFailure({ status: job.status }) : null;

    return {
        id: job.id,
        kind: jobKindSchema.parse(job.kind),
        sourceId,
        runId: job.runId,
        status: job.status as JobSnapshot["status"],
        attempts: job.attempts,
        maxAttempts: job.maxAttempts,
        errorCode: safeFailure ? safeFailure.errorCode : job.errorCode,
        error: safeFailure ? safeFailure.error : job.errorMessage,
        createdAt: job.createdAt.toISOString(),
        updatedAt: job.updatedAt.toISOString(),
        result: isStoryAgent || isOrphanActivity ? null : job.resultJson
            ? JSON.parse(job.resultJson) as unknown
            : null,
    };
}
