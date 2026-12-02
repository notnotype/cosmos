import { createHash } from "node:crypto";
import { z } from "zod";
import {
    agentInvocationV2InputSchema,
    reportSectionSchema,
    workspaceInputProjectionSchema,
    type WorkspaceInputProjection,
    type WorkspaceRevisionDetail,
} from "@cosmos/api-views";
import { canonicalJson } from "@notnotype/nb-workflow";
import type { WorkflowRun } from "@prisma/client";
import {
    WorkflowHostConflictError,
    toEnvelope,
    type WorkflowEnvelope,
} from "../../workflow/index.js";
import { workspaceSynthesisWorkflowInputSchema } from "../application/workspace-preparation.js";
import type { EnqueueWorkspaceSynthesisInput } from "../ports/workspaces-store.port.js";

export type WorkspaceRepoErrorCode =
    | "conflict"
    | "not_found"
    | "invalid_configuration"
    | "malformed_payload"
    | "dependency_unavailable";

const DEFAULT_REPO_MESSAGES: Record<WorkspaceRepoErrorCode, string> = {
    conflict: "Workspace synthesis conflict",
    not_found: "Workspace synthesis not found",
    invalid_configuration: "Workspace synthesis configuration invalid",
    malformed_payload: "Workspace synthesis data invalid",
    dependency_unavailable: "Workspace synthesis storage temporarily unavailable",
};

export class WorkspaceSynthesisRepositoryError extends Error {
    readonly retryable: boolean;

    constructor(readonly code: WorkspaceRepoErrorCode, message?: string, retryable = false) {
        super(message ?? DEFAULT_REPO_MESSAGES[code]);
        this.name = "WorkspaceSynthesisRepositoryError";
        this.retryable = code === "dependency_unavailable" && retryable;
    }
}

export class SlotRace extends Error {}

export const WORKFLOW_DEFINITION_KEY = "cosmos.workspace-synthesis";
export const TERMINAL_STATUSES = ["completed", "failed", "cancelled"];
export const PUBLIC_FAILURE_CODES: Record<string, true> = {
    timeout: true,
    authentication_required: true,
    rate_limited: true,
    budget_exhausted: true,
    invalid_configuration: true,
    dependency_unavailable: true,
    malformed_payload: true,
};
export const FENCE_FAILURES: Record<string, true> = {
    "Workflow action fence Run identity mismatch.": true,
    "Workflow Run fence lost or Kernel revision changed.": true,
    "Workflow Activity Job fence lost.": true,
    "Workflow Activity identity changed under fence.": true,
};

export function failRepo(code: WorkspaceRepoErrorCode, message?: string, retryable = false): never {
    throw new WorkspaceSynthesisRepositoryError(code, message, retryable);
}

export function checkedRepo<T>(parse: () => T): T {
    try {
        return parse();
    } catch (error) {
        if (error instanceof WorkspaceSynthesisRepositoryError) {
            throw error;
        }
        return failRepo("malformed_payload");
    }
}

export function errorCodeOf(error: unknown): string | undefined {
    return error instanceof Error && "code" in error ? String(error.code) : undefined;
}

function isCompetition(error: unknown): boolean {
    return (
        error instanceof SlotRace
        || ["P2034", "P1008", "P1001", "P1017", "ECONNRESET", "ECONNREFUSED", "EPIPE", "ETIMEDOUT"].includes(
            errorCodeOf(error) ?? "",
        )
        || (error instanceof Error
            && /SQLITE_(?:BUSY|LOCKED)|database (?:table )?is locked|write conflict|connection (?:closed|reset|refused|terminated)|server has closed the connection/i.test(
                error.message,
            ))
    );
}

function permanentStorageFailure(error: unknown): never {
    if (error instanceof WorkflowHostConflictError || ["P2002", "P2003", "P2004"].includes(errorCodeOf(error) ?? "")) {
        failRepo("conflict");
    }
    if (errorCodeOf(error) === "invalid_state" || errorCodeOf(error) === "serialization") {
        failRepo("malformed_payload");
    }
    if (error instanceof Error && error.name === "PrismaClientValidationError") {
        failRepo("invalid_configuration");
    }
    return failRepo("dependency_unavailable");
}

function delayMs(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

export async function safeStorage<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            return await operation();
        } catch (error) {
            if (error instanceof WorkspaceSynthesisRepositoryError) {
                throw error;
            }
            if (!isCompetition(error)) {
                permanentStorageFailure(error);
            }
            if (attempt === 2) {
                failRepo("dependency_unavailable", undefined, true);
            }
            await delayMs(attempt === 0 ? 50 : 150);
        }
    }
    return failRepo("dependency_unavailable", undefined, true);
}

export function isIdentity(value: unknown): value is string {
    return typeof value === "string" && value.trim().length > 0 && value.length <= 200;
}

export function snapshotOf(run: WorkflowRun): Record<string, unknown> {
    return checkedRepo(() => {
        const value = JSON.parse(run.inputSnapshotJson ?? "null") as unknown;
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            failRepo("malformed_payload");
        }
        const record = value as Record<string, unknown>;
        if (
            record.kind !== "workspace-synthesis"
            || !isIdentity(record.workspaceId)
            || !isIdentity(record.resolvedModelId)
        ) {
            failRepo("malformed_payload");
        }
        return record;
    });
}

export function toWorkflowEnvelope(row: WorkflowRun): WorkflowEnvelope {
    const { inputSnapshotJson, productRunJson } = row;
    if (inputSnapshotJson === null || productRunJson === null) {
        failRepo("malformed_payload");
    }
    return checkedRepo(() => toEnvelope({ ...row, inputSnapshotJson, productRunJson }));
}

export function validateReplayIdentity(input: EnqueueWorkspaceSynthesisInput): void {
    if (
        !isIdentity(input.workspaceId)
        || !isIdentity(input.idempotencyKey)
        || !/^[a-f0-9]{64}$/.test(input.requestHash)
        || input.definition?.key !== WORKFLOW_DEFINITION_KEY
        || input.definition.version !== "1"
        || !isIdentity(input.definition.manifestHash)
    ) {
        failRepo("invalid_configuration");
    }
}

export function validateNewRun(input: EnqueueWorkspaceSynthesisInput): void {
    try {
        if (!isIdentity(input.runId)) {
            failRepo("invalid_configuration");
        }
        const frozen = workspaceSynthesisWorkflowInputSchema.parse(input.inputSnapshot);
        if (frozen.workspaceId !== input.workspaceId) {
            failRepo("invalid_configuration");
        }
        workspaceInputProjectionSchema.parse(frozen.input);
        const invocation = agentInvocationV2InputSchema.parse({
            modelId: frozen.resolvedModelId,
            messages: frozen.messages,
            budget: frozen.budget,
        });
        if (invocation.budget.maxToolCalls !== 0 || invocation.budget.maxOutputTokens !== 6000) {
            failRepo("invalid_configuration");
        }
    } catch {
        failRepo("invalid_configuration");
    }
}

export function computeContentHash(
    detail: Pick<WorkspaceRevisionDetail, "headline" | "sections" | "input">,
): string {
    return createHash("sha256")
        .update(canonicalJson({ headline: detail.headline, sections: detail.sections, input: detail.input }))
        .digest("hex");
}

export function assertWorkspaceEvidence(
    sections: z.infer<typeof reportSectionSchema>[],
    frozenInput: WorkspaceInputProjection,
): void {
    for (const section of sections) {
        for (const evidence of section.evidence) {
            const matched = frozenInput.sources.some(
                (source) =>
                    !source.omitted
                    && source.representationVersion !== null
                    && Number.isSafeInteger(source.representationVersion)
                    && source.representationVersion > 0
                    && source.blockIds.length > 0
                    && source.entryId === evidence.entryId
                    && source.entryRevisionId === evidence.entryRevisionId
                    && source.representationVersion === evidence.representationVersion
                    && (evidence.blockId === undefined || source.blockIds.includes(evidence.blockId)),
            );
            if (!matched) {
                failRepo("malformed_payload");
            }
        }
    }
}
