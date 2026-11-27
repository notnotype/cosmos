import "reflect-metadata";
// @ts-expect-error Nest constants subpath has no bundled d.ts
import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import type { ArgumentMetadata, PipeTransform } from "@nestjs/common";

type RouteArgEntry = {
    index: number;
    data?: string;
    pipes?: Array<PipeTransform | (new () => PipeTransform)>;
};

/**
 * 在直调控制器方法的单元测试中，按 Nest `ROUTE_ARGS_METADATA` 真实执行参数级 Pipe
 * （如 `@Body(new SchemaPipe(...))` / `@Query(new SchemaPipe(...))`），确保漏挂或配错
 * Pipe 时单元测试立刻失败，同时保留毫秒级无端口执行速度。
 */
export function withPipes<T extends object>(controller: T): T {
    return new Proxy(controller, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver);
            if (typeof value !== "function" || typeof prop !== "string") {
                return value;
            }
            return async (...rawArgs: unknown[]) => {
                const metadata = (Reflect.getMetadata(
                    ROUTE_ARGS_METADATA,
                    target.constructor,
                    prop,
                ) ?? {}) as Record<string, RouteArgEntry>;
                const args = [...rawArgs];
                for (const entry of Object.values(metadata)) {
                    if (!entry.pipes?.length) continue;
                    let current = args[entry.index];
                    for (const pipe of entry.pipes) {
                        const instance = typeof pipe === "function" ? new pipe() : pipe;
                        current = await instance.transform(current, {
                            type: "custom",
                            data: entry.data,
                        } as ArgumentMetadata);
                    }
                    args[entry.index] = current;
                }
                return value.apply(target, args);
            };
        },
    });
}
