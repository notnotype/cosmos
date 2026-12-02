import {
    createWorkspaceCommandSchema,
    listWorkspacesQuerySchema,
    replaceWorkspaceBindingsCommandSchema,
    updateWorkspaceCommandSchema,
    updateWorkspaceInteractionStateCommandSchema,
    workspaceCommandAckSchema,
    workspaceDetailSchema,
    workspaceGenerationRequestSchema,
    workspaceGenerationSchema,
    workspaceInteractionStateSchema,
    workspaceListSchema,
    workspaceRevisionDetailSchema,
    type CreateWorkspaceCommand,
    type ListWorkspacesQuery,
    type ReplaceWorkspaceBindingsCommand,
    type UpdateWorkspaceCommand,
    type UpdateWorkspaceInteractionStateCommand,
    type WorkspaceCommandAck,
    type WorkspaceDetail,
    type WorkspaceGeneration,
    type WorkspaceGenerationRequest,
    type WorkspaceInteractionState,
    type WorkspaceList,
    type WorkspaceRevisionDetail,
} from "../index.js";
import { SystemConfigClient } from "./client-system-config.js";

/**
 * 工作区客户端：持续专题工作区 CRUD、输入绑定、交互状态与综合报告生成控制。
 */
export class WorkspacesClient extends SystemConfigClient {
    async listWorkspaces(query: ListWorkspacesQuery = {}): Promise<WorkspaceList> {
        const parsed = listWorkspacesQuerySchema.parse(query);
        const params = new URLSearchParams();
        if (parsed.limit !== undefined) {
            params.set("limit", String(parsed.limit));
        }
        if (parsed.kind !== undefined) {
            params.set("kind", parsed.kind);
        }
        const suffix = params.size ? `?${params.toString()}` : "";
        return this.request(`/api/v1/workspaces${suffix}`, {
            schema: workspaceListSchema,
        });
    }

    async createWorkspace(input: CreateWorkspaceCommand): Promise<WorkspaceDetail> {
        const payload = createWorkspaceCommandSchema.parse(input);
        return this.request("/api/v1/workspaces", {
            method: "POST",
            body: payload,
            schema: workspaceDetailSchema,
        });
    }

    async getWorkspace(workspaceId: string): Promise<WorkspaceDetail> {
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, {
            schema: workspaceDetailSchema,
        });
    }

    async updateWorkspace(workspaceId: string, input: UpdateWorkspaceCommand): Promise<WorkspaceDetail> {
        const payload = updateWorkspaceCommandSchema.parse(input);
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, {
            method: "PATCH",
            body: payload,
            schema: workspaceDetailSchema,
        });
    }

    async deleteWorkspace(workspaceId: string): Promise<WorkspaceCommandAck> {
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/removals`, {
            method: "POST",
            schema: workspaceCommandAckSchema,
        });
    }

    async replaceWorkspaceBindings(
        workspaceId: string,
        input: ReplaceWorkspaceBindingsCommand,
    ): Promise<WorkspaceDetail> {
        const payload = replaceWorkspaceBindingsCommandSchema.parse(input);
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/bindings`, {
            method: "PUT",
            body: payload,
            schema: workspaceDetailSchema,
        });
    }

    async updateWorkspaceInteractionState(
        workspaceId: string,
        input: UpdateWorkspaceInteractionStateCommand,
    ): Promise<WorkspaceInteractionState> {
        const payload = updateWorkspaceInteractionStateCommandSchema.parse(input);
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/interaction-state`, {
            method: "PUT",
            body: payload,
            schema: workspaceInteractionStateSchema,
        });
    }

    async enqueueWorkspaceGeneration(
        workspaceId: string,
        input: WorkspaceGenerationRequest,
        idempotencyKey: string,
    ): Promise<WorkspaceGeneration> {
        const key = idempotencyKey.trim();
        if (!key || key.length > 200) {
            throw new RangeError("A valid Idempotency-Key is required.");
        }
        const payload = workspaceGenerationRequestSchema.parse(input);
        return this.request(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/generations`, {
            method: "POST",
            headers: { "Idempotency-Key": key },
            body: payload,
            schema: workspaceGenerationSchema,
        });
    }

    async getWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration> {
        return this.request(
            `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/generations/${encodeURIComponent(runId)}`,
            { schema: workspaceGenerationSchema },
        );
    }

    async cancelWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration> {
        return this.request(
            `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/generations/${encodeURIComponent(runId)}/cancellations`,
            {
                method: "POST",
                body: {},
                schema: workspaceGenerationSchema,
            },
        );
    }

    async getWorkspaceRevision(workspaceId: string, revision: number): Promise<WorkspaceRevisionDetail> {
        if (!Number.isSafeInteger(revision) || revision < 1) {
            throw new RangeError("revision must be a positive safe integer.");
        }
        return this.request(
            `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/revisions/${encodeURIComponent(String(revision))}`,
            { schema: workspaceRevisionDetailSchema },
        );
    }
}
