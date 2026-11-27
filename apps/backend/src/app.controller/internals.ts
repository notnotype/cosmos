import { BadRequestException, ConflictException, InternalServerErrorException, NotFoundException } from "@nestjs/common";
import { z, ZodError } from "zod";
import {
    getSourceConfigurationSchema,
    idempotencyKeySchema,
    type SourceSnapshot,
} from "@cosmos/api-views";
import {
    ConnectionNotFoundError,
    ConnectionUpdateInvalidError,
    ConnectionVersionConflictError,
    InvalidModelSelectionError,
    WorkflowHostError,
} from "../composition/app-controller-deps.js";
export {
    productRunSchema,
    toProductWorkflowRunStatus,
    toPublicWorkflowRun,
} from "../modules/workflow/index.js";
import "reflect-metadata";

export function validationError(error: unknown): never {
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
 * Single error funnel for the Source write endpoints: schema issues become
 * validation failures, storage not-found/conflict codes map to their HTTP
 * contracts. Anything else reaching this funnel is a server-side failure
 * (storage down, migration missing, bug) and must surface as a 500 instead
 * of masquerading as an invalid client request.
 */
export function sourceCommandError(error: unknown): never {
    if (error instanceof ZodError) validationError(error);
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
        message: error instanceof Error ? error.message : "Source command failed.",
        retryable: false,
    });
}

/**
 * Error funnel for the Run control endpoints. `WorkflowHostError` codes map to
 * their HTTP contracts; anything else is a server-side failure and stays a 500.
 */
export function runControlError(error: unknown): never {
    if (error instanceof ZodError) validationError(error);
    if (error instanceof WorkflowHostError) {
        switch (error.code) {
            case "not_found":
                throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
            case "conflict":
                throw new ConflictException({ code: "conflict", message: error.message, retryable: false });
            case "invalid_state":
                throw new BadRequestException({ code: "invalid_state", message: error.message, retryable: false });
            default:
                throw new InternalServerErrorException({
                    code: "internal_error",
                    message: error.message,
                    retryable: false,
                });
        }
    }
    throw error;
}

/**
 * Error funnel for the Connection endpoints. ConnectionNotFoundError maps to
 * 404; the model-connection write errors keep their own codes so the UI can tell
 * "reload the row" (version conflict) from "pick another model" (invalid
 * selection) from "the command itself is wrong" (400). Anything else reaching
 * here is a server-side failure and stays a 500.
 */
export function connectionError(error: unknown): never {
    if (error instanceof ZodError) validationError(error);
    if (error instanceof ConnectionNotFoundError) {
        throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
    }
    if (error instanceof ConnectionVersionConflictError) {
        throw new ConflictException({ code: error.code, message: error.message, retryable: false });
    }
    if (error instanceof InvalidModelSelectionError) {
        throw new ConflictException({ code: error.code, message: error.message, retryable: false });
    }
    if (error instanceof ConnectionUpdateInvalidError) {
        throw new BadRequestException({ code: error.code, message: error.message, retryable: false });
    }
    throw error;
}

export function clampLimit(value: string | undefined): number {
    const parsed = Number.parseInt(value ?? "20", 10);
    if (!Number.isFinite(parsed)) {
        return 20;
    }
    return Math.min(Math.max(parsed, 1), 100);
}

export function parseEventCursor(value: string | undefined): number {
    const parsed = Number.parseInt(value ?? "0", 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function catalogPage<T>(items: readonly T[]): { items: T[]; nextCursor: null; snapshotAt: string } {
    return {
        items: [...items],
        nextCursor: null,
        snapshotAt: new Date().toISOString(),
    };
}

export function parsePositiveInteger(value: string): number {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException({
            code: "validation_failed",
            message: "Version must be a positive integer.",
            retryable: false,
        });
    }
    return parsed;
}

/**
 * 公开投影只带该 operation 声明的用户可填字段：白名单来自 canonical 配置 schema 的键
 * （EXT-006 的「API 按声明展示配置」），不再按 connectorId 硬编码——否则第二个 operation
 * 的字段（Bilibili `search` 的查询词）会被投影丢掉。读不到 schema 的来源（历史 kind
 * 投影）退回旧的 `feedUrl` 白名单。
 */
function projectSourceConfig(source: SourceSnapshot): Record<string, unknown> {
    const schema = getSourceConfigurationSchema(source.sourceDefinitionRef, source.operationId);
    const config: Record<string, unknown> = {};
    if (!(schema instanceof z.ZodObject)) {
        if (typeof source.config.feedUrl === "string") {
            config.feedUrl = source.config.feedUrl;
        }
        return config;
    }
    for (const key of Object.keys(schema.shape)) {
        const value = source.config[key];
        if (value !== undefined) {
            config[key] = value;
        }
    }
    return config;
}

export function toPublicSource(source: SourceSnapshot) {
    const config = projectSourceConfig(source);
    return {
        id: source.id,
        name: source.name,
        sourceDefinitionRef: source.sourceDefinitionRef,
        operationId: source.operationId,
        connectorId: source.connectorId,
        kind: source.kind,
        config,
        enabled: source.enabled,
        /** 计划的媒体预算（ADR-0014 语义）；null 表示跟随全局默认。 */
        mediaPolicy: source.mediaPolicy,
        revisionId: source.revisionId,
        createdAt: source.createdAt,
        updatedAt: source.updatedAt,
        lastRunAt: source.lastRunAt,
        lastError: source.lastError,
        // 计划派生的只读投影（ADR-0023 决策 2）：产品面的启停与计划编辑要用计划自己的
        // 身份与 revision 做 CAS，白名单漏掉它们会让计划端点永远拿不到 baseRevisionId。
        planId: source.planId,
        planRevisionId: source.planRevisionId,
        connectionId: source.connectionId ?? null,
        scheduleIntervalMs: source.scheduleIntervalMs ?? null,
    };
}

