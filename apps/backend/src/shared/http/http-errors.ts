import {
    BadRequestException,
    ConflictException,
    InternalServerErrorException,
    NotFoundException,
} from "@nestjs/common";
import { ZodError } from "zod";
import { idempotencyKeySchema } from "@cosmos/api-views";

export function throwValidationError(error: unknown): never {
    if (error instanceof ZodError) {
        throw new BadRequestException({
            code: "validation_failed",
            message: "Request validation failed.",
            details: error.flatten(),
            retryable: false,
        });
    }
    throw error;
}

export function requireIdempotencyKey(rawHeader?: string): string {
    const parsed = idempotencyKeySchema.safeParse(rawHeader ?? "");
    if (!parsed.success) {
        throw new BadRequestException({
            code: "validation_failed",
            message: "Idempotency-Key must be 1-300 characters.",
            retryable: false,
        });
    }
    return parsed.data;
}

/**
 * 统一领域命令写端点错误映射：Zod 校验错误转 400，已构造的 Nest HTTP 异常透传，
 * 带标准 `not_found`/`conflict`/`validation` 错误码的领域异常映射为对应状态码，
 * 其余未预期错误必须作为 500 暴露而不是伪装成客户端输入错误。
 */
export function mapDomainCommandError(error: unknown, fallbackMessage = "Command failed."): never {
    if (error instanceof ZodError) throwValidationError(error);
    if (error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ConflictException) {
        throw error;
    }
    if (error instanceof Error && "code" in error && error.code === "not_found") {
        throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
    }
    if (error instanceof Error && "code" in error && error.code === "conflict") {
        throw new ConflictException({ code: "conflict", message: error.message, retryable: false });
    }
    if (error instanceof Error && "code" in error && error.code === "validation") {
        throw new BadRequestException({ code: "validation_failed", message: error.message, retryable: false });
    }
    throw new InternalServerErrorException({
        code: "internal_error",
        message: error instanceof Error ? error.message : fallbackMessage,
        retryable: false,
    });
}

export function clampLimit(value: string | undefined): number {
    const parsed = Number.parseInt(value ?? "20", 10);
    if (!Number.isFinite(parsed)) {
        return 20;
    }
    return Math.min(Math.max(parsed, 1), 100);
}

export function parsePositiveInteger(value: string, message = "Version must be a positive integer."): number {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException({
            code: "validation_failed",
            message,
            retryable: false,
        });
    }
    return parsed;
}

export function catalogPage<T>(items: readonly T[]): { items: T[]; nextCursor: null; snapshotAt: string } {
    return {
        items: [...items],
        nextCursor: null,
        snapshotAt: new Date().toISOString(),
    };
}

/** 导出文件名：时间戳里的 `:` 在 Windows 上是非法字符，统一换成 `-`。 */
export function exportFileName(prefix: string, exportedAt: string): string {
    return `${prefix}-${exportedAt.replaceAll(":", "-")}.json`;
}
