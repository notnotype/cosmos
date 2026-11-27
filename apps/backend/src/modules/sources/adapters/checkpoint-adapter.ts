import type { SourceCheckpointOutput } from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { PrismaClient } from "@prisma/client";
import { parseJson, requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import {
    assertWorkflowActionFenceInTx,
    type DomainEventWriterPort,
    type HostActionExecutionFence,
} from "../../workflow/index.js";

/**
 * `Checkpoint` 表的唯一写入适配器（归属 `sources`）。
 * 跨模块事务 #58 `setWorkflowIngestCheckpoint` 经由 `UnitOfWork` 同事务调用
 * `workflow` 的 `DomainEventWriterPort` 与 fence 校验。
 */
export class PrismaCheckpointAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly logger?: LoggerPort,
    ) {}

    async getCheckpoint(planId: string): Promise<string | null> {
        const checkpoint = await this.prisma.checkpoint.findUnique({ where: { planId } });
        return checkpoint?.cursor ?? null;
    }

    async getCheckpointSnapshot(planId: string): Promise<{ cursor: string | null; revision: number }> {
        const checkpoint = await this.prisma.checkpoint.findUnique({ where: { planId } });
        return {
            cursor: checkpoint?.cursor ?? null,
            revision: checkpoint?.revision ?? 0,
        };
    }

    async setCheckpoint(planId: string, cursor: string | null): Promise<void> {
        try {
            await this.prisma.checkpoint.upsert({
                where: { planId },
                create: {
                    sourceInstanceId: planId.replace(/^plan:/u, ""),
                    planId,
                    cursor,
                },
                update: { cursor },
            });
        } catch (error) {
            this.logger?.error("storage.checkpoint.failed", { planId }, error);
            throw error;
        }
    }

    async setWorkflowIngestCheckpoint(input: {
        planId: string;
        workflowRunId: string;
        cursor: string | null;
        expectedRevision: number;
        itemCount: number;
        fence: HostActionExecutionFence;
        idempotencyKey: string;
    }): Promise<SourceCheckpointOutput> {
        return this.uow.run(async (tx) => {
            await assertWorkflowActionFenceInTx(tx, input.fence, input.workflowRunId);
            const existingEvent = await this.domainEvents.findByIdempotencyKey(
                tx,
                input.workflowRunId,
                input.idempotencyKey,
            );
            if (existingEvent) {
                const payload = parseJson<{
                    planId?: string;
                    cursor?: string | null;
                    revision?: number;
                    committed?: boolean;
                }>(existingEvent.payloadJson);
                if (payload?.planId !== input.planId) {
                    throw new Error("Checkpoint idempotency key conflicts with another plan.");
                }
                return {
                    planId: input.planId,
                    cursor: payload.cursor ?? null,
                    revision: payload.revision ?? input.expectedRevision,
                    committed: payload.committed === true,
                };
            }
            const db = requirePrismaTx(tx);
            const checkpoint = await db.checkpoint.findUnique({
                where: { planId: input.planId },
            });
            const currentRevision = checkpoint?.revision ?? 0;
            const currentCursor = checkpoint?.cursor ?? null;
            if (currentRevision !== input.expectedRevision) {
                await this.domainEvents.append(tx, {
                    type: "collection-plan.checkpoint.superseded.v1",
                    workflowRunId: input.workflowRunId,
                    idempotencyKey: input.idempotencyKey,
                    payload: {
                        planId: input.planId,
                        cursor: currentCursor,
                        revision: currentRevision,
                        committed: false,
                    },
                });
                return {
                    planId: input.planId,
                    cursor: currentCursor,
                    revision: currentRevision,
                    committed: false,
                };
            }
            const nextRevision = currentRevision + 1;
            if (checkpoint) {
                const updated = await db.checkpoint.updateMany({
                    where: {
                        planId: input.planId,
                        revision: input.expectedRevision,
                    },
                    data: {
                        cursor: input.cursor,
                        revision: nextRevision,
                        workflowRunId: input.workflowRunId,
                    },
                });
                if (updated.count !== 1) {
                    throw new Error("Checkpoint revision CAS lost.");
                }
            } else if (input.expectedRevision !== 0) {
                throw new Error("Checkpoint revision CAS expected a missing revision 0 row.");
            } else {
                await db.checkpoint.create({
                    data: {
                        sourceInstanceId: input.planId.replace(/^plan:/u, ""),
                        planId: input.planId,
                        cursor: input.cursor,
                        revision: nextRevision,
                        workflowRunId: input.workflowRunId,
                    },
                });
            }
            await this.domainEvents.append(tx, {
                type: "collection-plan.checkpoint.committed.v1",
                workflowRunId: input.workflowRunId,
                idempotencyKey: input.idempotencyKey,
                payload: {
                    planId: input.planId,
                    cursor: input.cursor,
                    revision: nextRevision,
                    itemCount: input.itemCount,
                    committed: true,
                },
            });
            return {
                planId: input.planId,
                cursor: input.cursor,
                revision: nextRevision,
                committed: true,
            };
        });
    }
}
