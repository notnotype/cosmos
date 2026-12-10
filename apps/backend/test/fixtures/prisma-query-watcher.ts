import type { Prisma, PrismaClient } from "@prisma/client";

/** 观测到的 SQL 事件：`params` 是 Prisma 序列化后的参数串，用它判断查询有没有设行数上限。 */
export type QueryEventRecord = {
    query: string;
    params: string;
};

export interface PrismaQueryWatcher {
    /**
     * 捕获 `operation()` 执行期间发出的全部 SQL 事件。
     *
     * Prisma 6 library 引擎的 `$on("query")` 经由独立的 N-API `ThreadsafeFunction` 队列
     * 异步投递，与 `engine.query()` Promise 返回走两条事件循环通道，不保证在 `await` 返回前
     * 送达：前序写入的尾条日志可能晚于清空落入窗口（计数偏多），本次调用的尾条日志也可能晚于
     * `await` 返回（漏记）。
     *
     * 单客户端共用同一条 FIFO 日志队列：在 `operation()` 前后各执行一条带唯一标记的轻量哨兵
     * 查询，并等到 `$on("query")` 收到该标记，即可无竞态地排空残留并确保本次全部日志已送达。
     */
    capture<T>(operation: () => Promise<T>): Promise<{
        result: T;
        events: readonly QueryEventRecord[];
    }>;
}

const FENCE_PREFIX = "__cosmos_query_fence_";
const FENCE_TIMEOUT_MS = 5_000;

let nextFenceId = 0;

/**
 * 为已开启 `log: [{ emit: "event", level: "query" }]` 的测试客户端挂载带 FIFO 栅栏的 SQL 观测器。
 */
export function watchPrismaQueries(prisma: PrismaClient): PrismaQueryWatcher {
    // `$on("query")` 的重载由客户端构造参数里的 log 推出，测试夹具按普适 PrismaClient 交出时
    // 拿不到该字面量；调用方须确保构造客户端时开启了 query event，否则哨兵会在超时后报错。
    const client: PrismaClient<Prisma.PrismaClientOptions, "query"> = prisma as PrismaClient<
        Prisma.PrismaClientOptions,
        "query"
    >;

    const pendingFences = new Map<string, () => void>();
    let capturing = false;
    let currentEvents: QueryEventRecord[] = [];

    client.$on("query", (event) => {
        if (event.query.includes(FENCE_PREFIX)) {
            for (const [marker, resolve] of pendingFences) {
                if (event.query.includes(marker)) {
                    pendingFences.delete(marker);
                    resolve();
                    break;
                }
            }
            return;
        }
        if (capturing) {
            currentEvents.push({ query: event.query, params: event.params });
        }
    });

    async function flush(): Promise<void> {
        const marker = `${FENCE_PREFIX}${++nextFenceId}__`;
        let timer: NodeJS.Timeout | undefined;
        const fenceSeen = new Promise<void>((resolve, reject) => {
            pendingFences.set(marker, resolve);
            timer = setTimeout(() => {
                pendingFences.delete(marker);
                reject(
                    new Error(
                        `Timed out waiting for Prisma query event fence (${marker}); ensure PrismaClient was created with log: [{ emit: "event", level: "query" }].`,
                    ),
                );
            }, FENCE_TIMEOUT_MS);
        });

        try {
            await prisma.$queryRawUnsafe(`SELECT 1 AS "${marker}"`);
            await fenceSeen;
        } finally {
            clearTimeout(timer);
            pendingFences.delete(marker);
        }
    }

    return {
        async capture<T>(operation: () => Promise<T>): Promise<{
            result: T;
            events: readonly QueryEventRecord[];
        }> {
            if (capturing) {
                throw new Error("Concurrent capture() calls on the same PrismaQueryWatcher are not supported.");
            }
            await flush();
            currentEvents = [];
            capturing = true;
            try {
                const result = await operation();
                await flush();
                return { result, events: currentEvents };
            } finally {
                capturing = false;
            }
        },
    };
}
