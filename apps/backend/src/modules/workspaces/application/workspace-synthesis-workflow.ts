import { agentInvocationOutputSchema, normalizeReportInput } from "@cosmos/api-views";
import type { JsonValue, WorkflowDefinition } from "@notnotype/nb-workflow";
import { ActionExecutionError } from "../../workflow/index.js";
import { workspaceSynthesisWorkflowInputSchema } from "./workspace-preparation.js";
import { workspaceSynthesisWorkflowManifestHash } from "./workspace-synthesis-workflow-control.js";

export const WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES = {
    budget_exhausted: "Workspace synthesis output budget exhausted.",
    malformed_payload: "Workspace synthesis data invalid",
} as const;

function malformed(): ActionExecutionError {
    return new ActionExecutionError(
        "malformed_payload",
        WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES.malformed_payload,
        false,
    );
}

function toJson(value: unknown): JsonValue {
    return JSON.parse(JSON.stringify(value)) as JsonValue;
}

export function createWorkspaceSynthesisWorkflowDefinition(): WorkflowDefinition<JsonValue, JsonValue> & {
    inputSchema: typeof workspaceSynthesisWorkflowInputSchema;
    requiredActionRefs: readonly string[];
    kind: "knowledge";
} {
    return {
        key: "cosmos.workspace-synthesis",
        version: "1",
        manifestHash: workspaceSynthesisWorkflowManifestHash,
        kind: "knowledge",
        requires: {
            durability: "durable",
            processRestart: true,
            concurrentExecution: true,
            multiWorker: true,
            leases: true,
            externalReceipts: true,
            valueReferences: true,
        },
        inputSchema: workspaceSynthesisWorkflowInputSchema,
        requiredActionRefs: ["agent.invoke@2", "workspace-artifact.publish@1"],
        run: (workflow, raw) =>
            runWorkspaceSynthesisWorkflow(raw, (ref, input, options) => workflow.callAction(ref, input, options)),
    };
}

export async function runWorkspaceSynthesisWorkflow(
    raw: unknown,
    callAction: (ref: string, input: JsonValue, options: { key: string }) => Promise<JsonValue>,
): Promise<JsonValue> {
    const snapshot = workspaceSynthesisWorkflowInputSchema.parse(raw);
    const rawOutput = await callAction(
        "agent.invoke@2",
        toJson({
            modelId: snapshot.resolvedModelId,
            messages: snapshot.messages,
            budget: snapshot.budget,
            tools: [],
        }),
        { key: "workspace.synthesis.invoke" },
    );
    const parsed = agentInvocationOutputSchema.safeParse(rawOutput);
    if (!parsed.success) {
        throw malformed();
    }
    const output = parsed.data;
    if (output.finishReason === "length") {
        throw new ActionExecutionError(
            "budget_exhausted",
            WORKSPACE_SYNTHESIS_WORKFLOW_ERROR_MESSAGES.budget_exhausted,
            false,
        );
    }
    if (output.finishReason !== "stop" || output.toolCalls.length > 0) {
        throw malformed();
    }

    let report: ReturnType<typeof normalizeReportInput>;
    try {
        report = normalizeReportInput(JSON.parse(output.content));
    } catch {
        throw malformed();
    }
    if (!report.success) {
        throw malformed();
    }

    for (const section of report.data.sections) {
        for (const evidence of section.evidence) {
            const matched = snapshot.input.sources.some(
                (source) =>
                    !source.omitted
                    && source.entryId === evidence.entryId
                    && source.entryRevisionId === evidence.entryRevisionId
                    && source.representationVersion === evidence.representationVersion
                    && (evidence.blockId === undefined || source.blockIds.includes(evidence.blockId)),
            );
            if (!matched) {
                throw malformed();
            }
        }
    }

    return callAction(
        "workspace-artifact.publish@1",
        toJson({
            ...report.data,
            producerVersion: "workspace-synthesis@1",
            provider: output.provider,
            model: output.model,
            usage: output.usage,
            ...(output.cost === undefined ? {} : { cost: output.cost }),
        }),
        { key: "workspace.synthesis.publish" },
    );
}
