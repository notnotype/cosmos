import { z } from "zod";
import {
    agentInvocationOutputSchema,
    reportSectionSchema,
    workspaceCustomPageSchema,
    workspaceRenderModeSchema,
    workspaceRevisionDetailSchema,
    type ActionDefinition,
} from "@cosmos/api-views";
import { ActionExecutionError, type HostActionExecutionContext, type RegisteredAction } from "../../workflow/index.js";
import type { WorkspaceSynthesisStorePort } from "../ports/workspaces-store.port.js";

export const workspaceArtifactPublishInputSchema = z.object({
    renderMode: workspaceRenderModeSchema.default("report"),
    headline: z.string().trim().min(1).max(300),
    sections: z.array(reportSectionSchema).max(8).optional(),
    customPage: workspaceCustomPageSchema.optional(),
    producerVersion: z.string().min(1).max(200),
    provider: z.string().min(1).max(200),
    model: z.string().min(1).max(200),
    usage: agentInvocationOutputSchema.shape.usage.optional(),
    cost: agentInvocationOutputSchema.shape.cost,
}).strict().superRefine((value, context) => {
    if (value.renderMode === "report") {
        if (!value.sections || value.sections.length < 1) {
            context.addIssue({
                code: "custom",
                path: ["sections"],
                message: "Report revision must contain at least one section.",
            });
        }
        if (value.customPage !== undefined) {
            context.addIssue({
                code: "custom",
                path: ["customPage"],
                message: "Report revision must not include customPage.",
            });
        }
        return;
    }
    if (value.customPage === undefined) {
        context.addIssue({
            code: "custom",
            path: ["customPage"],
            message: "Custom HTML revision must include customPage.",
        });
    }
    if (value.sections !== undefined && value.sections.length !== 0) {
        context.addIssue({
            code: "custom",
            path: ["sections"],
            message: "Custom HTML revision must not include non-empty sections.",
        });
    }
});

export function createWorkspaceArtifactPublishAction(
    store: Pick<WorkspaceSynthesisStorePort, "publishWorkspaceRevision">,
): RegisteredAction {
    const definition: ActionDefinition = {
        ref: "workspace-artifact.publish@1",
        manifestHash: "builtin:workspace-artifact.publish@1",
        kind: "artifact",
        description: "Publish a Workspace synthesis revision under its host execution fence.",
        capabilities: ["library:write"],
        executionPlacement: "host",
        inputSchema: workspaceArtifactPublishInputSchema,
        outputSchema: workspaceRevisionDetailSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: { maxAttempts: 1, backoffMs: 0 },
        },
    };

    return {
        definition,
        handler: async (raw: unknown, context: HostActionExecutionContext) => {
            if (context.signal.aborted) {
                throw new ActionExecutionError("timeout", "Workspace synthesis publication cancelled.", false);
            }
            const parsed = workspaceArtifactPublishInputSchema.safeParse(raw);
            if (!parsed.success) {
                throw new ActionExecutionError("malformed_payload", "Workspace synthesis data invalid", false);
            }
            try {
                return await store.publishWorkspaceRevision({
                    ...parsed.data,
                    workflowRunId: context.fence.workflowRunId,
                    fence: context.fence,
                });
            } catch (error) {
                const parsedCode = z
                    .enum(["invalid_configuration", "dependency_unavailable", "malformed_payload"])
                    .safeParse(error instanceof Error && "code" in error ? error.code : null);
                throw new ActionExecutionError(
                    parsedCode.success ? parsedCode.data : "malformed_payload",
                    "Workspace synthesis publication failed.",
                    false,
                );
            }
        },
    };
}
