import type { WorkspaceArtifactRevision, WorkspaceInteractionState, WorkflowRun } from "@prisma/client";
import {
    workspaceGenerationSchema,
    workspaceInteractionStateSchema,
    workspaceRefreshPolicySchema,
    workspaceRevisionDetailSchema,
    workspaceRevisionSummarySchema,
    type WorkspaceGeneration,
    type WorkspaceInteractionState as PublicWorkspaceInteractionState,
    type WorkspaceRefreshPolicy,
    type WorkspaceRevisionDetail,
    type WorkspaceRevisionSummary,
} from "@cosmos/api-views";

export function parseWorkspaceSnapshotModelId(inputSnapshotJson: string | null): string | null {
    if (!inputSnapshotJson) {
        return null;
    }
    try {
        const parsed = JSON.parse(inputSnapshotJson) as Record<string, unknown>;
        return typeof parsed.resolvedModelId === "string" && parsed.resolvedModelId.trim().length > 0
            ? parsed.resolvedModelId
            : null;
    } catch {
        return null;
    }
}

export function toWorkspaceRevisionSummary(row: WorkspaceArtifactRevision): WorkspaceRevisionSummary {
    return workspaceRevisionSummarySchema.parse({
        id: row.id,
        revision: row.revision,
        renderMode: row.renderMode,
        headline: row.headline,
        producer: row.producer,
        producerVersion: row.producerVersion,
        provider: row.provider,
        model: row.model,
        ...(row.usageJson === null ? {} : { usage: JSON.parse(row.usageJson) }),
        ...(row.costJson === null ? {} : { cost: JSON.parse(row.costJson) }),
        workflowRunId: row.workflowRunId,
        createdAt: row.createdAt.toISOString(),
    });
}

export function toWorkspaceRevisionDetail(row: WorkspaceArtifactRevision): WorkspaceRevisionDetail {
    return workspaceRevisionDetailSchema.parse({
        ...toWorkspaceRevisionSummary(row),
        sections: JSON.parse(row.sectionsJson),
        ...(row.customPayloadJson === null ? {} : { customPage: JSON.parse(row.customPayloadJson) }),
        input: JSON.parse(row.inputJson),
    });
}

export function toWorkspaceInteractionState(
    workspaceId: string,
    workspaceCreatedAt: Date,
    row: WorkspaceInteractionState | null,
): PublicWorkspaceInteractionState {
    if (!row) {
        return workspaceInteractionStateSchema.parse({
            workspaceId,
            schemaVersion: 1,
            revision: 0,
            notes: "",
            checklist: [],
            updatedAt: workspaceCreatedAt.toISOString(),
        });
    }
    const parsed = JSON.parse(row.stateJson) as { notes?: unknown; checklist?: unknown };
    return workspaceInteractionStateSchema.parse({
        workspaceId,
        schemaVersion: 1,
        revision: row.revision,
        notes: typeof parsed.notes === "string" ? parsed.notes : "",
        checklist: Array.isArray(parsed.checklist) ? parsed.checklist : [],
        updatedAt: row.updatedAt.toISOString(),
    });
}

export function toActiveWorkspaceGeneration(
    workspaceId: string,
    run: WorkflowRun | null | undefined,
): WorkspaceGeneration | null {
    if (!run || !["queued", "running", "waiting"].includes(run.status)) {
        return null;
    }
    return workspaceGenerationSchema.parse({
        runId: run.id,
        workspaceId,
        status: run.status === "queued" ? "queued" : "running",
        modelId: parseWorkspaceSnapshotModelId(run.inputSnapshotJson),
        publishedRevision: null,
        provider: null,
        model: null,
        errorCode: null,
        createdAt: run.createdAt.toISOString(),
        updatedAt: run.updatedAt.toISOString(),
    });
}

export function parseWorkspaceRefreshPolicy(raw: string | null): WorkspaceRefreshPolicy | null {
    if (raw === null) {
        return null;
    }
    try {
        const parsed = workspaceRefreshPolicySchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}

export function serializeWorkspaceRefreshPolicy(policy: WorkspaceRefreshPolicy | null | undefined): string | null {
    if (policy === null || policy === undefined) {
        return null;
    }
    return JSON.stringify(workspaceRefreshPolicySchema.parse(policy));
}
