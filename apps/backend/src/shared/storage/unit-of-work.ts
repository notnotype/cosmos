import type { Prisma, PrismaClient } from "@prisma/client";

declare const transactionContextBrand: unique symbol;

/**
 * 跨模块事务上下文的不透明令牌。
 *
 * 应用层与端口签名只依赖此接口，看不到 Prisma 类型；适配器在存储边界内通过
 * `requirePrismaTx` / `resolvePrismaClient` 解出同一事务客户端，禁止使用
 * AsyncLocalStorage 隐式传递或自行开启嵌套事务。
 */
export interface TransactionContext {
    readonly [transactionContextBrand]: true;
}

export interface UnitOfWork {
    run<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T>;
}

const txClientRegistry = new WeakMap<TransactionContext, Prisma.TransactionClient>();

/**
 * 在存储边界内部把不透明 `TransactionContext` 还原为当前事务的 Prisma 客户端。
 * 传入非 `PrismaUnitOfWork` 创建的上下文时立即抛错，防止误用全局 client 破坏原子性。
 */
export function requirePrismaTx(tx: TransactionContext): Prisma.TransactionClient {
    const client = txClientRegistry.get(tx);
    if (!client) {
        throw new Error("Invalid TransactionContext: must be created by PrismaUnitOfWork.run().");
    }
    return client;
}

/**
 * 当方法既支持单独调用也支持加入外层 `UnitOfWork` 事务时，按是否传入 `tx` 解析客户端。
 */
export function resolvePrismaClient(
    prisma: PrismaClient,
    tx?: TransactionContext,
): PrismaClient | Prisma.TransactionClient {
    return tx ? requirePrismaTx(tx) : prisma;
}

/**
 * 允许现有内部事务回调把已有 `Prisma.TransactionClient` 桥接为 `TransactionContext`，
 * 供同一事务内的模块端口复用。
 */
export function wrapPrismaTx<T>(
    client: Prisma.TransactionClient,
    work: (tx: TransactionContext) => Promise<T>,
): Promise<T> {
    const token = Object.freeze({}) as TransactionContext;
    txClientRegistry.set(token, client);
    return work(token).finally(() => {
        txClientRegistry.delete(token);
    });
}

export class PrismaUnitOfWork implements UnitOfWork {
    constructor(private readonly prisma: PrismaClient) {}

    async run<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T> {
        return this.prisma.$transaction(async (txClient) => {
            return wrapPrismaTx(txClient, work);
        });
    }
}
