import { BadRequestException, type PipeTransform } from "@nestjs/common";
import type { ZodError, ZodType } from "zod";

export interface SchemaPipeOptions {
    defaultValue?: unknown;
    message?: string | ((error: ZodError) => string);
    includeDetails?: boolean;
}

export function buildValidationException(error: ZodError, options: SchemaPipeOptions = {}): BadRequestException {
    const message = typeof options.message === "function"
        ? options.message(error)
        : (options.message ?? "Request validation failed.");
    const includeDetails = options.includeDetails ?? (options.message === undefined);
    return new BadRequestException(
        includeDetails
            ? {
                code: "validation_failed",
                message,
                details: error.flatten(),
                retryable: false,
            }
            : {
                code: "validation_failed",
                message,
                retryable: false,
            },
    );
}

/**
 * 以 `@cosmos/api-views` Zod schema 为唯一来源执行校验，并在失败时按该路由既有的
 * HTTP 400 错误信封抛出异常。供显式 body 体积/权限前置检查之后的路径与 `SchemaPipe` 共用。
 */
export function parseWithSchema<T>(
    schema: ZodType<T>,
    value: unknown,
    options: SchemaPipeOptions = {},
): T {
    const input = value === undefined && options.defaultValue !== undefined
        ? options.defaultValue
        : value;
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
        throw buildValidationException(parsed.error, options);
    }
    return parsed.data;
}

/**
 * Nest 参数级 Zod 校验管道。控制器通过 `@Body(new SchemaPipe(schema))` /
 * `@Query(new SchemaPipe(schema))` 复用 `@cosmos/api-views` schema。
 */
export class SchemaPipe<T> implements PipeTransform<unknown, T> {
    constructor(
        private readonly schema: ZodType<T>,
        private readonly options: SchemaPipeOptions = {},
    ) {}

    transform(value: unknown): T {
        return parseWithSchema(this.schema, value, this.options);
    }
}
