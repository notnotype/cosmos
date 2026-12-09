import { describe, expect, it } from "vitest";
import {
    createWorkspaceCommandSchema,
    listWorkspacesQuerySchema,
    normalizeReportInput,
    replaceWorkspaceBindingsCommandSchema,
    updateWorkspaceCommandSchema,
    updateWorkspaceInteractionStateCommandSchema,
    workspaceCommandAckSchema,
    workspaceDetailSchema,
    workspaceGenerationRequestSchema,
    workspaceGenerationSchema,
    workspaceInputBindingSchema,
    workspaceInputProjectionSchema,
    workspaceInteractionStateSchema,
    workspaceLimits,
    workspaceListSchema,
    workspaceRefreshPolicySchema,
    workspaceRequestHashInputSchema,
    workspaceCustomPageSchema,
    workspaceRenderModeSchema,
    workspaceRevisionDetailSchema,
    workspaceRevisionSummarySchema,
    workspaceSummarySchema,
} from "../src/index.js";

const now = "2026-12-02T00:00:00.000Z";
const reference = { entryId: "entry-1", entryRevisionId: "entry-rev-1", representationVersion: 1, blockId: "b1" };
const sectionInput = {
    heading: "核心事实",
    kind: "fact" as const,
    blocks: [{ type: "paragraph" as const, data: { inlines: [{ type: "text" as const, text: "已核实内容" }] } }],
    evidence: [reference],
};

function makeSections() {
    const result = normalizeReportInput({ headline: "工作区综合报告", sections: [sectionInput] });
    if (!result.success) {
        throw new Error("Invalid report fixture");
    }
    return result.data.sections;
}

const makeRevisionSummary = () => ({
    id: "ws-rev-1",
    revision: 1,
    headline: "工作区综合报告",
    producer: "agent",
    producerVersion: "1",
    provider: "openai",
    model: "gpt-5",
    usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200 },
    cost: { input: 0.001, output: 0.002, total: 0.003, currency: "USD" as const },
    workflowRunId: "run-1",
    createdAt: now,
});

const makeInputProjection = () => ({
    bindings: [
        { targetType: "topic" as const, targetId: "topic-1", isPrimaryAnchor: true },
        { targetType: "story" as const, targetId: "story-2", isPrimaryAnchor: false },
    ],
    stories: [{ storyId: "story-1", storyRevisionId: "story-rev-1", title: "Story 1" }],
    sources: [
        {
            storyId: "story-1",
            storyRevisionId: "story-rev-1",
            entryId: "entry-1",
            entryRevisionId: "entry-rev-1",
            representationVersion: 1,
            blockIds: ["b1"],
            includedCharacterCount: 500,
            truncated: false,
            omitted: false,
            reason: null,
        },
    ],
    omittedStoryCount: 0,
    omittedSourceCount: 0,
});

const makeGeneration = () => ({
    runId: "run-2",
    workspaceId: "ws-1",
    status: "queued" as const,
    modelId: "model-1",
    publishedRevision: null,
    provider: null,
    model: null,
    errorCode: null,
    createdAt: now,
    updatedAt: now,
});

const makeBinding = () => ({
    id: "bind-1",
    targetType: "topic" as const,
    targetId: "topic-1",
    isPrimaryAnchor: true,
    position: 0,
    targetTitle: "AI 基础设施",
    targetAvailable: true,
    createdAt: now,
});

const makeInteractionState = () => ({
    workspaceId: "ws-1",
    schemaVersion: 1 as const,
    revision: 1,
    notes: "跟踪进度备注",
    checklist: [{ id: "item-1", text: "阅读来源 1", done: false, updatedAt: now }],
    updatedAt: now,
});

const makeSummary = () => ({
    id: "ws-1",
    title: "AI 基础设施跟踪",
    description: "持续跟踪主要厂商进展",
    kind: "dossier" as const,
    revision: 1,
    bindingCount: 1,
    freshness: "up_to_date" as const,
    refreshPolicy: null,
    latestRevision: makeRevisionSummary(),
    activeGeneration: null,
    createdAt: now,
    updatedAt: now,
});

describe("workspace strict public contracts", () => {
    it.each([
        ["binding", workspaceInputBindingSchema, makeBinding()],
        ["interaction state", workspaceInteractionStateSchema, makeInteractionState()],
        ["input projection", workspaceInputProjectionSchema, makeInputProjection()],
        ["hash input", workspaceRequestHashInputSchema, { workspaceId: "ws-1", modelId: null }],
        ["generation request", workspaceGenerationRequestSchema, { modelId: "model-1" }],
        ["generation", workspaceGenerationSchema, makeGeneration()],
        ["revision summary", workspaceRevisionSummarySchema, makeRevisionSummary()],
        [
            "revision detail",
            workspaceRevisionDetailSchema,
            { ...makeRevisionSummary(), sections: makeSections(), input: makeInputProjection() },
        ],
        ["workspace summary", workspaceSummarySchema, makeSummary()],
        [
            "workspace detail",
            workspaceDetailSchema,
            {
                ...makeSummary(),
                bindings: [makeBinding()],
                currentRevision: {
                    ...makeRevisionSummary(),
                    sections: makeSections(),
                    input: makeInputProjection(),
                },
                revisions: [makeRevisionSummary()],
                interactionState: makeInteractionState(),
            },
        ],
        ["workspace list", workspaceListSchema, { items: [makeSummary()] }],
        ["command ack", workspaceCommandAckSchema, { ok: true as const, workspaceId: "ws-1" }],
        ["refresh policy", workspaceRefreshPolicySchema, { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true }],
    ] as const)("%s accepts valid input and rejects unknown fields", (_name, schema, value) => {
        expect(schema.safeParse(value).success).toBe(true);
        expect(schema.safeParse({ ...value, rogue: "forbidden" }).success).toBe(false);
    });

    it("enforces createWorkspaceCommandSchema limits, duplicate bindings, and single primary anchor", () => {
        expect(createWorkspaceCommandSchema.parse({
            title: "  我的工作区  ",
            kind: "learning",
        })).toEqual({
            title: "我的工作区",
            kind: "learning",
        });

        expect(createWorkspaceCommandSchema.safeParse({
            title: "ok",
            kind: "dossier",
            bindings: [
                { targetType: "topic", targetId: "t-1", isPrimaryAnchor: true },
                { targetType: "story", targetId: "s-1", isPrimaryAnchor: false },
            ],
        }).success).toBe(true);

        // Duplicate (targetType, targetId) rejected
        expect(createWorkspaceCommandSchema.safeParse({
            title: "dup",
            kind: "dossier",
            bindings: [
                { targetType: "topic", targetId: "t-1" },
                { targetType: "topic", targetId: "t-1" },
            ],
        }).success).toBe(false);

        // Same targetId with different targetType is allowed
        expect(createWorkspaceCommandSchema.safeParse({
            title: "diff-type",
            kind: "brief",
            bindings: [
                { targetType: "topic", targetId: "id-1", isPrimaryAnchor: true },
                { targetType: "story", targetId: "id-1" },
            ],
        }).success).toBe(true);

        // Multiple primary anchors rejected
        expect(createWorkspaceCommandSchema.safeParse({
            title: "multi-primary",
            kind: "timeline",
            bindings: [
                { targetType: "topic", targetId: "t-1", isPrimaryAnchor: true },
                { targetType: "story", targetId: "s-1", isPrimaryAnchor: true },
            ],
        }).success).toBe(false);

        // Exceeding maxBindings rejected
        const tooMany = Array.from({ length: workspaceLimits.maxBindings + 1 }, (_, index) => ({
            targetType: "story" as const,
            targetId: `s-${index}`,
        }));
        expect(createWorkspaceCommandSchema.safeParse({
            title: "too-many",
            kind: "dossier",
            bindings: tooMany,
        }).success).toBe(false);

        // Empty or over-limit title/description rejected
        expect(createWorkspaceCommandSchema.safeParse({ title: "   ", kind: "dossier" }).success).toBe(false);
        expect(createWorkspaceCommandSchema.safeParse({
            title: "a".repeat(workspaceLimits.maxTitleLength + 1),
            kind: "dossier",
        }).success).toBe(false);
        expect(createWorkspaceCommandSchema.safeParse({
            title: "ok",
            description: "d".repeat(workspaceLimits.maxDescriptionLength + 1),
            kind: "dossier",
        }).success).toBe(false);
    });

    it("enforces updateWorkspaceCommandSchema and replaceWorkspaceBindingsCommandSchema rules", () => {
        expect(updateWorkspaceCommandSchema.safeParse({ expectedRevision: 1 }).success).toBe(false);
        expect(updateWorkspaceCommandSchema.safeParse({ expectedRevision: 0, title: "x" }).success).toBe(false);
        expect(updateWorkspaceCommandSchema.safeParse({ expectedRevision: 1, title: "新标题" }).success).toBe(true);
        expect(updateWorkspaceCommandSchema.safeParse({ expectedRevision: 1, description: "", kind: "brief" }).success).toBe(true);
        expect(updateWorkspaceCommandSchema.safeParse({
            expectedRevision: 1,
            refreshPolicy: { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true },
        }).success).toBe(true);
        expect(updateWorkspaceCommandSchema.safeParse({
            expectedRevision: 1,
            refreshPolicy: null,
        }).success).toBe(true);

        expect(replaceWorkspaceBindingsCommandSchema.safeParse({
            expectedRevision: 1,
            bindings: [],
        }).success).toBe(true);
        expect(replaceWorkspaceBindingsCommandSchema.safeParse({
            expectedRevision: 1,
            bindings: [
                { targetType: "saved_view", targetId: "sv-1", isPrimaryAnchor: true },
                { targetType: "story", targetId: "st-1", isPrimaryAnchor: true },
            ],
        }).success).toBe(false);
        expect(replaceWorkspaceBindingsCommandSchema.safeParse({
            expectedRevision: 1,
            bindings: [
                { targetType: "saved_view", targetId: "sv-1" },
                { targetType: "saved_view", targetId: "sv-1" },
            ],
        }).success).toBe(false);
    });

    it("enforces interaction state checklist and notes bounds", () => {
        expect(updateWorkspaceInteractionStateCommandSchema.safeParse({
            expectedRevision: 0,
            notes: "n".repeat(workspaceLimits.maxNotesLength),
            checklist: [{ id: "c-1", text: "t".repeat(workspaceLimits.maxChecklistTextLength), done: true, updatedAt: now }],
        }).success).toBe(true);

        expect(updateWorkspaceInteractionStateCommandSchema.safeParse({
            expectedRevision: 0,
            notes: "n".repeat(workspaceLimits.maxNotesLength + 1),
            checklist: [],
        }).success).toBe(false);

        expect(updateWorkspaceInteractionStateCommandSchema.safeParse({
            expectedRevision: 0,
            notes: "",
            checklist: Array.from({ length: workspaceLimits.maxChecklistItems + 1 }, (_, index) => ({
                id: `c-${index}`,
                text: "step",
                done: false,
                updatedAt: now,
            })),
        }).success).toBe(false);

        // Duplicate checklist IDs rejected
        expect(updateWorkspaceInteractionStateCommandSchema.safeParse({
            expectedRevision: 0,
            notes: "",
            checklist: [
                { id: "dup", text: "first", done: false, updatedAt: now },
                { id: "dup", text: "second", done: true, updatedAt: now },
            ],
        }).success).toBe(false);
    });

    it("enforces workspaceGenerationSchema completion and error invariants", () => {
        expect(workspaceGenerationSchema.safeParse({
            ...makeGeneration(),
            status: "completed",
            publishedRevision: 1,
            provider: "openai",
            model: "gpt-5",
            cost: { input: 0.01, output: 0.02, total: 0.03, currency: "USD" },
        }).success).toBe(true);

        expect(workspaceGenerationSchema.safeParse({
            ...makeGeneration(),
            status: "completed",
            publishedRevision: null,
        }).success).toBe(false);

        expect(workspaceGenerationSchema.safeParse({
            ...makeGeneration(),
            status: "failed",
            errorCode: "budget_exhausted",
        }).success).toBe(true);

        expect(workspaceGenerationSchema.safeParse({
            ...makeGeneration(),
            status: "running",
            errorCode: "timeout",
        }).success).toBe(false);
    });

    it("parses listWorkspacesQuerySchema", () => {
        expect(listWorkspacesQuerySchema.parse({ limit: "10", kind: "timeline" })).toEqual({
            limit: 10,
            kind: "timeline",
        });
        expect(listWorkspacesQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    });

    it("validates workspaceRefreshPolicySchema bounds, default onlyWhenStale, and strictness", () => {
        expect(workspaceRefreshPolicySchema.parse({
            enabled: true,
            intervalMs: 60_000,
        })).toEqual({
            enabled: true,
            intervalMs: 60_000,
            onlyWhenStale: true,
        });
        expect(workspaceRefreshPolicySchema.parse({
            enabled: false,
            intervalMs: workspaceLimits.maxRefreshIntervalMs,
            onlyWhenStale: false,
        })).toEqual({
            enabled: false,
            intervalMs: workspaceLimits.maxRefreshIntervalMs,
            onlyWhenStale: false,
        });

        expect(workspaceRefreshPolicySchema.safeParse({
            enabled: true,
            intervalMs: workspaceLimits.minRefreshIntervalMs - 1,
        }).success).toBe(false);
        expect(workspaceRefreshPolicySchema.safeParse({
            enabled: true,
            intervalMs: workspaceLimits.maxRefreshIntervalMs + 1,
        }).success).toBe(false);
        expect(workspaceRefreshPolicySchema.safeParse({
            enabled: true,
            intervalMs: 1_500.5,
        }).success).toBe(false);
        expect(workspaceRefreshPolicySchema.safeParse({
            enabled: true,
            intervalMs: 60_000,
            extra: "forbidden",
        }).success).toBe(false);

        expect(createWorkspaceCommandSchema.parse({
            title: "定时工作区",
            kind: "dossier",
            refreshPolicy: { enabled: true, intervalMs: 3_600_000 },
        }).refreshPolicy).toEqual({
            enabled: true,
            intervalMs: 3_600_000,
            onlyWhenStale: true,
        });
    });

    it("accepts custom workspace kind and custom_html revision contract while rejecting mismatched payloads", () => {
        expect(workspaceRenderModeSchema.parse("report")).toBe("report");
        expect(workspaceRenderModeSchema.parse("custom_html")).toBe("custom_html");
        expect(createWorkspaceCommandSchema.parse({ title: "自定义视图", kind: "custom" }).kind).toBe("custom");

        const validCustomPage = {
            summary: "带筛选交互的可视化页面。",
            html: "<h1>Interactive Page</h1><script>document.title='ok';</script>",
            htmlSha256: "a".repeat(64),
            byteSize: 64,
            evidence: [reference],
        };
        expect(workspaceCustomPageSchema.parse(validCustomPage)).toEqual(validCustomPage);

        const parsedDetail = workspaceRevisionDetailSchema.parse({
            ...makeRevisionSummary(),
            renderMode: "custom_html",
            sections: [],
            customPage: validCustomPage,
            input: makeInputProjection(),
        });
        expect(parsedDetail.renderMode).toBe("custom_html");
        expect(parsedDetail.customPage?.htmlSha256).toBe("a".repeat(64));

        // Legacy report summary defaults renderMode to "report"
        expect(workspaceRevisionSummarySchema.parse(makeRevisionSummary()).renderMode).toBe("report");

        // Mismatched payloads fail closed
        expect(workspaceRevisionDetailSchema.safeParse({
            ...makeRevisionSummary(),
            renderMode: "custom_html",
            sections: [],
            input: makeInputProjection(),
        }).success).toBe(false);
        expect(workspaceRevisionDetailSchema.safeParse({
            ...makeRevisionSummary(),
            renderMode: "custom_html",
            sections: makeSections(),
            customPage: validCustomPage,
            input: makeInputProjection(),
        }).success).toBe(false);
        expect(workspaceRevisionDetailSchema.safeParse({
            ...makeRevisionSummary(),
            renderMode: "report",
            sections: makeSections(),
            customPage: validCustomPage,
            input: makeInputProjection(),
        }).success).toBe(false);
        expect(workspaceCustomPageSchema.safeParse({
            ...validCustomPage,
            html: "a".repeat(workspaceLimits.maxCustomHtmlBytes + 1),
            byteSize: workspaceLimits.maxCustomHtmlBytes + 1,
        }).success).toBe(false);
    });
});
