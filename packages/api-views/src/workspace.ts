import { z } from "zod";
import { triggerIntervalSchema } from "./base.js";
import { agentInvocationOutputSchema, agentInvocationUsageSchema } from "./agent.js";
import { evidenceRefSchema } from "./content-representation.js";
import { configuredModelSnapshotSchema } from "./provider-model.js";
import { deepReadErrorCodeSchema, reportSectionSchema } from "./story-deep-read.js";

export const workspaceLimits = {
    maxTitleLength: 160,
    maxDescriptionLength: 2_000,
    maxBindings: 20,
    maxStories: 12,
    maxSourcesPerStory: 3,
    maxTotalSources: 16,
    maxSourceCharacters: 6_000,
    maxTotalCharacters: 60_000,
    maxRevisionsListed: 50,
    maxChecklistItems: 100,
    maxChecklistTextLength: 300,
    maxNotesLength: 10_000,
    maxReportBytes: 200 * 1024,
    maxCustomHtmlBytes: 256 * 1024,
    maxCustomSummaryLength: 600,
    maxCustomEvidence: 30,
    minRefreshIntervalMs: 1_000,
    maxRefreshIntervalMs: 31 * 24 * 60 * 60 * 1_000,
    defaultRefreshIntervalMs: 24 * 60 * 60 * 1_000,
} as const;

const idSchema = z.string().trim().min(1).max(200);
const isoDateSchema = z.string().datetime();
const positiveIntSchema = z.number().int().min(1).safe();
const nonNegativeIntSchema = z.number().int().min(0).safe();

const existingCost = agentInvocationOutputSchema.shape.cost.unwrap();
const workspaceCostSchema = existingCost.extend({
    input: z.number().finite().nonnegative(),
    output: z.number().finite().nonnegative(),
    total: z.number().finite().nonnegative(),
    cacheWrite: z.number().finite().nonnegative().optional(),
    cacheRead: z.number().finite().nonnegative().optional(),
    currency: configuredModelSnapshotSchema.shape.currency.removeDefault(),
}).strict();

const workspaceUsageSchema = agentInvocationUsageSchema.extend({
    inputTokens: nonNegativeIntSchema,
    outputTokens: nonNegativeIntSchema,
    totalTokens: nonNegativeIntSchema,
    cacheWriteTokens: nonNegativeIntSchema.optional(),
    cacheReadTokens: nonNegativeIntSchema.optional(),
}).strict();

export const workspaceKindSchema = z.enum(["dossier", "brief", "timeline", "learning", "custom"]);
export type WorkspaceKind = z.infer<typeof workspaceKindSchema>;

export const workspaceRenderModeSchema = z.enum(["report", "custom_html"]);
export type WorkspaceRenderMode = z.infer<typeof workspaceRenderModeSchema>;

const sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const workspaceCustomPageSchema = z.object({
    summary: z.string().trim().min(1).max(workspaceLimits.maxCustomSummaryLength),
    html: z.string().min(1).refine(
        (value) => new TextEncoder().encode(value).byteLength <= workspaceLimits.maxCustomHtmlBytes,
        `Custom HTML exceeds ${workspaceLimits.maxCustomHtmlBytes} bytes.`,
    ),
    htmlSha256: sha256HexSchema,
    byteSize: positiveIntSchema.max(workspaceLimits.maxCustomHtmlBytes),
    evidence: z.array(evidenceRefSchema).min(1).max(workspaceLimits.maxCustomEvidence),
}).strict();
export type WorkspaceCustomPage = z.infer<typeof workspaceCustomPageSchema>;

export const workspaceBindingTargetTypeSchema = z.enum(["topic", "story", "saved_view"]);
export type WorkspaceBindingTargetType = z.infer<typeof workspaceBindingTargetTypeSchema>;

export const workspaceFreshnessSchema = z.enum(["never_generated", "up_to_date", "stale"]);
export type WorkspaceFreshness = z.infer<typeof workspaceFreshnessSchema>;

export const workspaceRefreshPolicySchema = z.object({
    enabled: z.boolean(),
    intervalMs: triggerIntervalSchema,
    onlyWhenStale: z.boolean().default(true),
}).strict();
export type WorkspaceRefreshPolicy = z.infer<typeof workspaceRefreshPolicySchema>;

export const workspaceInputBindingInputSchema = z.object({
    targetType: workspaceBindingTargetTypeSchema,
    targetId: idSchema,
    isPrimaryAnchor: z.boolean().optional(),
}).strict();
export type WorkspaceInputBindingInput = z.infer<typeof workspaceInputBindingInputSchema>;

export const workspaceInputBindingSchema = z.object({
    id: idSchema,
    targetType: workspaceBindingTargetTypeSchema,
    targetId: idSchema,
    isPrimaryAnchor: z.boolean(),
    position: nonNegativeIntSchema,
    targetTitle: z.string().nullable(),
    targetAvailable: z.boolean(),
    createdAt: isoDateSchema,
}).strict();
export type WorkspaceInputBinding = z.infer<typeof workspaceInputBindingSchema>;

function validateBindingInputs(
    bindings: readonly WorkspaceInputBindingInput[],
    context: z.RefinementCtx,
): void {
    const seen = new Set<string>();
    let primaryCount = 0;
    for (const binding of bindings) {
        const key = `${binding.targetType}:${binding.targetId}`;
        if (seen.has(key)) {
            context.addIssue({
                code: "custom",
                path: ["bindings"],
                message: "Duplicate workspace bindings are not allowed.",
            });
            return;
        }
        seen.add(key);
        if (binding.isPrimaryAnchor === true) {
            primaryCount += 1;
            if (primaryCount > 1) {
                context.addIssue({
                    code: "custom",
                    path: ["bindings"],
                    message: "At most one binding may be marked as primary anchor.",
                });
                return;
            }
        }
    }
}

export const workspaceChecklistItemSchema = z.object({
    id: idSchema,
    text: z.string().trim().min(1).max(workspaceLimits.maxChecklistTextLength),
    done: z.boolean(),
    updatedAt: isoDateSchema,
}).strict();
export type WorkspaceChecklistItem = z.infer<typeof workspaceChecklistItemSchema>;

export const workspaceInteractionStateSchema = z.object({
    workspaceId: idSchema,
    schemaVersion: z.literal(1),
    revision: nonNegativeIntSchema,
    notes: z.string().max(workspaceLimits.maxNotesLength),
    checklist: z.array(workspaceChecklistItemSchema).max(workspaceLimits.maxChecklistItems),
    updatedAt: isoDateSchema,
}).strict();
export type WorkspaceInteractionState = z.infer<typeof workspaceInteractionStateSchema>;

export const updateWorkspaceInteractionStateCommandSchema = z.object({
    expectedRevision: nonNegativeIntSchema,
    notes: z.string().max(workspaceLimits.maxNotesLength),
    checklist: z.array(workspaceChecklistItemSchema).max(workspaceLimits.maxChecklistItems),
}).strict().superRefine((value, context) => {
    const seen = new Set<string>();
    for (const item of value.checklist) {
        if (seen.has(item.id)) {
            context.addIssue({
                code: "custom",
                path: ["checklist"],
                message: "Duplicate checklist item IDs are not allowed.",
            });
            return;
        }
        seen.add(item.id);
    }
});
export type UpdateWorkspaceInteractionStateCommand = z.infer<typeof updateWorkspaceInteractionStateCommandSchema>;

export const workspaceInputStoryCoverageSchema = z.object({
    storyId: idSchema,
    storyRevisionId: idSchema,
    title: z.string(),
}).strict();
export type WorkspaceInputStoryCoverage = z.infer<typeof workspaceInputStoryCoverageSchema>;

export const workspaceInputSourceCoverageSchema = z.object({
    storyId: idSchema,
    storyRevisionId: idSchema,
    entryId: idSchema,
    entryRevisionId: idSchema,
    representationVersion: positiveIntSchema.nullable(),
    blockIds: z.array(z.string().min(1)),
    includedCharacterCount: nonNegativeIntSchema,
    truncated: z.boolean(),
    omitted: z.boolean(),
    reason: z.enum(["unavailable", "no_usable_block", "budget"]).nullable(),
}).strict();
export type WorkspaceInputSourceCoverage = z.infer<typeof workspaceInputSourceCoverageSchema>;

export const workspaceInputProjectionSchema = z.object({
    bindings: z.array(z.object({
        targetType: workspaceBindingTargetTypeSchema,
        targetId: idSchema,
        isPrimaryAnchor: z.boolean(),
    }).strict()),
    stories: z.array(workspaceInputStoryCoverageSchema),
    sources: z.array(workspaceInputSourceCoverageSchema),
    omittedStoryCount: nonNegativeIntSchema,
    omittedSourceCount: nonNegativeIntSchema,
}).strict();
export type WorkspaceInputProjection = z.infer<typeof workspaceInputProjectionSchema>;

export const workspaceRequestHashInputSchema = z.object({
    workspaceId: idSchema,
    modelId: idSchema.nullable(),
}).strict();
export type WorkspaceRequestHashInput = z.infer<typeof workspaceRequestHashInputSchema>;

export const workspaceGenerationRequestSchema = z.object({
    modelId: idSchema.optional(),
}).strict();
export type WorkspaceGenerationRequest = z.infer<typeof workspaceGenerationRequestSchema>;

export const workspaceGenerationStatusSchema = z.enum([
    "queued",
    "running",
    "completed",
    "failed",
    "cancelled",
]);
export type WorkspaceGenerationStatus = z.infer<typeof workspaceGenerationStatusSchema>;

export const workspaceGenerationSchema = z.object({
    runId: idSchema,
    workspaceId: idSchema,
    status: workspaceGenerationStatusSchema,
    modelId: idSchema.nullable(),
    publishedRevision: positiveIntSchema.nullable(),
    provider: z.string().nullable(),
    model: z.string().nullable(),
    usage: workspaceUsageSchema.optional(),
    cost: workspaceCostSchema.optional(),
    errorCode: deepReadErrorCodeSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
}).strict().superRefine((generation, context) => {
    if (
        (generation.status === "completed") !== (generation.publishedRevision !== null)
        || (generation.status !== "failed" && generation.errorCode !== null)
        || (generation.cost !== undefined && generation.publishedRevision === null)
    ) {
        context.addIssue({
            code: "custom",
            message: "Generation state disagrees with publication.",
        });
    }
});
export type WorkspaceGeneration = z.infer<typeof workspaceGenerationSchema>;

export const workspaceRevisionSummarySchema = z.object({
    id: idSchema,
    revision: positiveIntSchema,
    renderMode: workspaceRenderModeSchema.default("report"),
    headline: z.string().min(1),
    producer: z.string().min(1),
    producerVersion: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    usage: workspaceUsageSchema.optional(),
    cost: workspaceCostSchema.optional(),
    workflowRunId: idSchema,
    createdAt: isoDateSchema,
}).strict();
export type WorkspaceRevisionSummary = z.infer<typeof workspaceRevisionSummarySchema>;

export const workspaceRevisionDetailSchema = workspaceRevisionSummarySchema.extend({
    sections: z.array(reportSectionSchema).max(8),
    customPage: workspaceCustomPageSchema.optional(),
    input: workspaceInputProjectionSchema,
}).strict().superRefine((detail, context) => {
    if (detail.renderMode === "report") {
        if (detail.sections.length < 1) {
            context.addIssue({
                code: "custom",
                path: ["sections"],
                message: "Report revision must contain at least one section.",
            });
        }
        if (detail.customPage !== undefined) {
            context.addIssue({
                code: "custom",
                path: ["customPage"],
                message: "Report revision must not include customPage.",
            });
        }
        return;
    }
    if (detail.customPage === undefined) {
        context.addIssue({
            code: "custom",
            path: ["customPage"],
            message: "Custom HTML revision must include customPage.",
        });
    }
    if (detail.sections.length !== 0) {
        context.addIssue({
            code: "custom",
            path: ["sections"],
            message: "Custom HTML revision must have empty sections.",
        });
    }
});
export type WorkspaceRevisionDetail = z.infer<typeof workspaceRevisionDetailSchema>;

export const workspaceSummarySchema = z.object({
    id: idSchema,
    title: z.string().min(1),
    description: z.string(),
    kind: workspaceKindSchema,
    revision: positiveIntSchema,
    bindingCount: nonNegativeIntSchema,
    freshness: workspaceFreshnessSchema,
    refreshPolicy: workspaceRefreshPolicySchema.nullable(),
    latestRevision: workspaceRevisionSummarySchema.nullable(),
    activeGeneration: workspaceGenerationSchema.nullable(),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
}).strict();
export type WorkspaceSummary = z.infer<typeof workspaceSummarySchema>;

export const workspaceDetailSchema = workspaceSummarySchema.extend({
    bindings: z.array(workspaceInputBindingSchema),
    currentRevision: workspaceRevisionDetailSchema.nullable(),
    revisions: z.array(workspaceRevisionSummarySchema),
    interactionState: workspaceInteractionStateSchema,
}).strict();
export type WorkspaceDetail = z.infer<typeof workspaceDetailSchema>;

export const workspaceListSchema = z.object({
    items: z.array(workspaceSummarySchema),
}).strict();
export type WorkspaceList = z.infer<typeof workspaceListSchema>;

export const listWorkspacesQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    kind: workspaceKindSchema.optional(),
}).strict();
export type ListWorkspacesQuery = z.infer<typeof listWorkspacesQuerySchema>;

export const createWorkspaceCommandSchema = z.object({
    title: z.string().trim().min(1).max(workspaceLimits.maxTitleLength),
    description: z.string().max(workspaceLimits.maxDescriptionLength).optional(),
    kind: workspaceKindSchema,
    bindings: z.array(workspaceInputBindingInputSchema).max(workspaceLimits.maxBindings).optional(),
    refreshPolicy: workspaceRefreshPolicySchema.nullable().optional(),
}).strict().superRefine((value, context) => {
    if (value.bindings) {
        validateBindingInputs(value.bindings, context);
    }
});
export type CreateWorkspaceCommand = z.infer<typeof createWorkspaceCommandSchema>;

export const updateWorkspaceCommandSchema = z.object({
    expectedRevision: positiveIntSchema,
    title: z.string().trim().min(1).max(workspaceLimits.maxTitleLength).optional(),
    description: z.string().max(workspaceLimits.maxDescriptionLength).optional(),
    kind: workspaceKindSchema.optional(),
    refreshPolicy: workspaceRefreshPolicySchema.nullable().optional(),
}).strict().superRefine((value, context) => {
    if (
        value.title === undefined
        && value.description === undefined
        && value.kind === undefined
        && value.refreshPolicy === undefined
    ) {
        context.addIssue({
            code: "custom",
            message: "At least one field (title, description, kind, or refreshPolicy) must be provided.",
        });
    }
});
export type UpdateWorkspaceCommand = z.infer<typeof updateWorkspaceCommandSchema>;

export const replaceWorkspaceBindingsCommandSchema = z.object({
    expectedRevision: positiveIntSchema,
    bindings: z.array(workspaceInputBindingInputSchema).max(workspaceLimits.maxBindings),
}).strict().superRefine((value, context) => {
    validateBindingInputs(value.bindings, context);
});
export type ReplaceWorkspaceBindingsCommand = z.infer<typeof replaceWorkspaceBindingsCommandSchema>;

export const workspaceCommandAckSchema = z.object({
    ok: z.literal(true),
    workspaceId: idSchema,
}).strict();
export type WorkspaceCommandAck = z.infer<typeof workspaceCommandAckSchema>;
