import { createHash } from "node:crypto";
import { canonicalJson, UuidIdGenerator, type JsonValue } from "@notnotype/nb-workflow";
import { z } from "zod";
import {
    deepReadErrorCodeSchema,
    workspaceGenerationRequestSchema,
    workspaceGenerationSchema,
    workspaceRequestHashInputSchema,
    workspaceRevisionDetailSchema,
    type WorkspaceGeneration,
    type WorkspaceGenerationRequest,
    type WorkspaceRevisionDetail,
} from "@cosmos/api-views";
import type { SystemConfigRepository } from "../../agent/index.js";
import type { ContentQuery } from "../../content/index.js";
import type { WorkflowEnvelope, WorkflowHostStore } from "../../workflow/index.js";
import type {
    WorkspaceBindingTargetResolverPort,
    WorkspaceStoryReaderPort,
    WorkspaceSynthesisStorePort,
    WorkspacesStorePort,
} from "../ports/workspaces-store.port.js";
import {
    prepareWorkspaceSynthesis,
    WorkspaceSynthesisError,
    workspaceSynthesisWorkflowInputSchema,
} from "./workspace-preparation.js";

export const workspaceSynthesisWorkflowManifestHash = "builtin:cosmos.workspace-synthesis@1";

export function workspaceSynthesisRequestHash(workspaceId: string, modelId?: string): string {
    return createHash("sha256")
        .update(canonicalJson(workspaceRequestHashInputSchema.parse({ workspaceId, modelId: modelId ?? null })))
        .digest("hex");
}

function toJson(value: unknown): JsonValue {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

export interface WorkspaceSynthesisWorkflowControlOptions {
    store: WorkspaceSynthesisStorePort;
    workspaces?: Pick<WorkspacesStorePort, "getWorkspace">;
    workflows: Pick<WorkflowHostStore, "loadWorkflowEnvelope" | "findWorkflowEnvelopeByIdempotencyKey">;
    targetResolver: Pick<WorkspaceBindingTargetResolverPort, "expandBindingStoryIds">;
    stories: WorkspaceStoryReaderPort;
    content: Pick<ContentQuery, "structuredContent">;
    systemConfig: Pick<
        SystemConfigRepository,
        "getDefaultModelId" | "getModelSelection" | "getStoryAgentTimeoutSeconds"
    >;
    failureCodes?: { getStoryAgentFailureCode(runId: string, definitionKey?: string): Promise<string | null> };
}

const idSchema = z.string().trim().min(1).max(200);

export class WorkspaceSynthesisWorkflowControl {
    constructor(private readonly options: WorkspaceSynthesisWorkflowControlOptions) {}

    async enqueueWorkspaceGeneration(
        input: WorkspaceGenerationRequest & { workspaceId: string; idempotencyKey: string },
    ): Promise<WorkspaceGeneration> {
        return this.safe(async () => {
            const workspaceId = idSchema.parse(input.workspaceId);
            const key = idSchema.parse(input.idempotencyKey);
            const request = workspaceGenerationRequestSchema.parse({
                ...(input.modelId === undefined ? {} : { modelId: input.modelId }),
            });
            const requestHash = workspaceSynthesisRequestHash(workspaceId, request.modelId);
            const existing = await this.options.store.findWorkspaceGenerationRequest(key);
            if (existing) {
                if (existing.workspaceId !== workspaceId || existing.requestHash !== requestHash) {
                    throw new WorkspaceSynthesisError("conflict");
                }
                return this.project(existing.run, workspaceId);
            }

            if (this.options.workspaces) {
                const detail = await this.options.workspaces.getWorkspace(workspaceId);
                if (detail.activeGeneration && ["queued", "running"].includes(detail.activeGeneration.status)) {
                    throw new WorkspaceSynthesisError("conflict", "该工作区已有进行中的生成任务");
                }
            }

            const modelId = request.modelId ?? (await this.options.systemConfig.getDefaultModelId());
            const selection = modelId ? await this.options.systemConfig.getModelSelection(modelId) : null;
            if (!modelId || !selection || selection.model.id !== modelId || selection.providerState !== "active") {
                throw new WorkspaceSynthesisError(
                    "invalid_configuration",
                    "invalid_configuration: 请先在模型配置中启用默认模型",
                );
            }

            const timeoutSeconds = await this.options.systemConfig.getStoryAgentTimeoutSeconds();
            const snapshot = await prepareWorkspaceSynthesis(
                {
                    workspaces: this.options.store,
                    targetResolver: this.options.targetResolver,
                    stories: this.options.stories,
                    content: this.options.content,
                },
                workspaceId,
                modelId,
                timeoutSeconds * 1000,
            );

            const result = await this.options.store.enqueueWorkspaceSynthesis({
                workspaceId,
                requestHash,
                runId: new UuidIdGenerator().nextId("run"),
                idempotencyKey: key,
                definition: {
                    key: "cosmos.workspace-synthesis",
                    version: "1",
                    manifestHash: workspaceSynthesisWorkflowManifestHash,
                },
                inputSnapshot: toJson(snapshot),
                productRun: { workspaceId, status: "queued" },
            });
            return this.project(result.run, workspaceId);
        });
    }

    async getWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration> {
        return this.safe(async () => {
            const validWorkspaceId = idSchema.parse(workspaceId);
            const validRunId = idSchema.parse(runId);
            const run = await this.options.workflows.loadWorkflowEnvelope(validRunId);
            if (!run) {
                throw new WorkspaceSynthesisError("not_found");
            }
            return this.project(run, validWorkspaceId);
        });
    }

    async cancelWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration> {
        return this.safe(async () => {
            const validWorkspaceId = idSchema.parse(workspaceId);
            const validRunId = idSchema.parse(runId);
            const run = await this.options.store.cancelWorkspaceGeneration(validWorkspaceId, validRunId);
            return this.project(run, validWorkspaceId);
        });
    }

    async getWorkspaceRevision(workspaceId: string, revision: number): Promise<WorkspaceRevisionDetail> {
        return this.safe(async () => {
            const validWorkspaceId = idSchema.parse(workspaceId);
            const validRevision = z.number().int().positive().safe().parse(revision);
            const detail = workspaceRevisionDetailSchema.parse(
                await this.options.store.getWorkspaceRevision(validWorkspaceId, validRevision),
            );
            if (detail.revision !== validRevision) {
                throw new WorkspaceSynthesisError("not_found");
            }
            return detail;
        });
    }

    private async project(run: WorkflowEnvelope, workspaceId: string): Promise<WorkspaceGeneration> {
        const snapshot = workspaceSynthesisWorkflowInputSchema.safeParse(run.inputSnapshot);
        if (
            run.definition.key !== "cosmos.workspace-synthesis"
            || run.definition.version !== "1"
            || !snapshot.success
            || snapshot.data.workspaceId !== workspaceId
        ) {
            throw new WorkspaceSynthesisError("not_found");
        }
        const publishedMatch = await this.options.store.findWorkspaceRevisionByRun(run.runId);
        if (
            publishedMatch
            && (publishedMatch.workspaceId !== workspaceId || publishedMatch.revision.workflowRunId !== run.runId)
        ) {
            throw new WorkspaceSynthesisError("not_found");
        }
        const published = publishedMatch?.revision ?? null;
        const status = published
            ? "completed"
            : run.status === "completed"
                ? "failed"
                : run.status === "waiting"
                    ? "running"
                    : run.status;

        let rawCode: string | null = null;
        if (status === "failed") {
            rawCode = (await this.options.failureCodes?.getStoryAgentFailureCode(
                run.runId,
                "cosmos.workspace-synthesis",
            )) ?? null;
            if (!rawCode && this.options.store.getWorkspaceWorkflowFailureCode) {
                rawCode = await this.options.store.getWorkspaceWorkflowFailureCode(run.runId);
            }
        }
        const parsedCode = deepReadErrorCodeSchema.safeParse(rawCode);

        return workspaceGenerationSchema.parse({
            runId: run.runId,
            workspaceId,
            status,
            modelId: snapshot.data.resolvedModelId,
            publishedRevision: published?.revision ?? null,
            provider: published?.provider ?? null,
            model: published?.model ?? null,
            ...(published?.usage === undefined ? {} : { usage: published.usage }),
            ...(published?.cost === undefined ? {} : { cost: published.cost }),
            errorCode: status === "failed" ? (parsedCode.success ? parsedCode.data : "generation_failed") : null,
            createdAt: run.createdAt,
            updatedAt: run.updatedAt,
        });
    }

    private async safe<T>(operation: () => Promise<T>): Promise<T> {
        try {
            return await operation();
        } catch (error) {
            if (error instanceof WorkspaceSynthesisError) {
                throw error;
            }
            const code = error instanceof Error && "code" in error ? error.code : undefined;
            const known = z
                .enum(["not_found", "conflict", "invalid_configuration", "malformed_payload", "dependency_unavailable"])
                .safeParse(code);
            if (known.success) {
                const retryable =
                    known.data === "dependency_unavailable"
                    && error instanceof Error
                    && "retryable" in error
                    && error.retryable === true;
                throw new WorkspaceSynthesisError(known.data, error instanceof Error ? error.message : undefined, retryable);
            }
            throw new WorkspaceSynthesisError(error instanceof z.ZodError ? "validation" : "dependency_unavailable");
        }
    }
}
