import type { TransactionContext } from "../../../shared/storage/index.js";

export interface DomainEventInput {
    type: string;
    aggregateType?: string;
    aggregateId?: string;
    runId?: string | null;
    workflowRunId?: string | null;
    idempotencyKey?: string | null;
    payload: unknown;
}

/**
 * `DomainEvent` 表的唯一写入端口（唯一所有者：`workflow`）。
 * 所有业务模块必须在同一个 `UnitOfWork` 事务中通过此端口追加领域事件。
 */
export interface DomainEventWriterPort {
    append(tx: TransactionContext, input: DomainEventInput): Promise<void>;
    findByIdempotencyKey(
        tx: TransactionContext,
        workflowRunId: string,
        idempotencyKey: string,
    ): Promise<{ type: string; payloadJson: string } | null>;
}
