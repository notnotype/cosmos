import { describe, expect, it, vi } from "vitest";
import { workspaceLimits, type WorkspaceKind } from "@cosmos/api-views";
import {
    prepareWorkspaceSynthesis,
    workspaceSynthesisWorkflowInputSchema,
    type WorkspacePreparationDeps,
} from "../../../src/modules/workspaces/index.js";

const now = "2026-12-01T00:00:00.000Z";

function makeStructuredContent(entryId: string, entryRevisionId: string, text: string, blockId = "b1") {
    return {
        entryId,
        entryRevisionId,
        contentText: text,
        readingMode: "representation" as const,
        evidenceStatus: "available" as const,
        representation: {
            id: `rep-${entryRevisionId}`,
            entryRevisionId,
            representationVersion: 1,
            parserVersion: "test",
            status: "complete" as const,
            contentText: text,
            createdAt: now,
            blocks: [{ id: blockId, type: "paragraph" as const, data: { inlines: [{ type: "text" as const, text }] } }],
        },
    };
}

function makeDeps(overrides: Partial<WorkspacePreparationDeps> = {}): WorkspacePreparationDeps {
    return {
        workspaces: {
            readWorkspaceForPreparation: vi.fn(async () => ({
                id: "ws-1",
                title: "Workspace",
                description: "Desc",
                kind: "dossier" as const,
                bindings: [
                    { targetType: "topic" as const, targetId: "t1", isPrimaryAnchor: false },
                    { targetType: "story" as const, targetId: "s-anchor", isPrimaryAnchor: true },
                ],
            })),
        },
        targetResolver: {
            expandBindingStoryIds: vi.fn(async (bindings) => {
                expect(bindings[0]?.isPrimaryAnchor).toBe(true);
                return Array.from({ length: 14 }, (_, idx) => `story-${idx}`);
            }),
        },
        stories: {
            readStory: vi.fn(async (storyId) => ({
                storyId,
                storyRevisionId: `sr-${storyId}`,
                title: `Title ${storyId}`,
                sources: [
                    { entryId: `e-${storyId}-1`, entryRevisionId: `er-${storyId}-1` },
                    { entryId: `e-${storyId}-2`, entryRevisionId: `er-${storyId}-2` },
                    { entryId: `e-${storyId}-3`, entryRevisionId: `er-${storyId}-3` },
                    { entryId: `e-${storyId}-4`, entryRevisionId: `er-${storyId}-4` },
                ],
            })),
        },
        content: {
            structuredContent: vi.fn(async (target) => {
                const entryId = target.entryRevisionId.replace(/^er-/, "e-");
                return makeStructuredContent(entryId, target.entryRevisionId, `Body for ${target.entryRevisionId}`);
            }),
        },
        ...overrides,
    };
}

describe("prepareWorkspaceSynthesis", () => {
    it("orders primary anchor first, caps at 12 stories / 3 per story / 16 total sources, and isolates raw text to messages", async () => {
        const deps = makeDeps();
        const snapshot = await prepareWorkspaceSynthesis(deps, "ws-1", "model-1", 120_000);

        expect(snapshot.input.stories).toHaveLength(workspaceLimits.maxStories);
        expect(snapshot.input.omittedStoryCount).toBe(2);
        const includedSources = snapshot.input.sources.filter((item) => !item.omitted);
        expect(includedSources).toHaveLength(workspaceLimits.maxTotalSources);
        expect(snapshot.input.omittedSourceCount).toBeGreaterThan(0);

        // Raw source text must appear in messages[1] ONLY, never in input projection
        expect(JSON.stringify(snapshot.input)).not.toContain("Body for");
        expect(snapshot.messages[1]?.content).toContain("Body for er-story-0-1");
        expect(snapshot.messages[0]?.content).toContain('"headline"');
        expect(snapshot.messages[0]?.content).toContain("Only cite supplied source identities");
    });

    it("enforces 6k per-source and 60k total character budgets", async () => {
        const chunk2500 = "x".repeat(2500);
        const deps = makeDeps({
            targetResolver: {
                expandBindingStoryIds: vi.fn(async () => Array.from({ length: 12 }, (_, i) => `s-${i}`)),
            },
            stories: {
                readStory: vi.fn(async (storyId) => ({
                    storyId,
                    storyRevisionId: `sr-${storyId}`,
                    title: storyId,
                    sources: [{ entryId: `e-${storyId}`, entryRevisionId: `er-${storyId}` }],
                })),
            },
            content: {
                structuredContent: vi.fn(async (target) => ({
                    entryId: target.entryRevisionId.replace(/^er-/, "e-"),
                    entryRevisionId: target.entryRevisionId,
                    contentText: chunk2500,
                    readingMode: "representation" as const,
                    evidenceStatus: "available" as const,
                    representation: {
                        id: "rep",
                        entryRevisionId: target.entryRevisionId,
                        representationVersion: 1,
                        parserVersion: "test",
                        status: "complete" as const,
                        contentText: chunk2500,
                        createdAt: now,
                        blocks: [
                            { id: "b1", type: "paragraph" as const, data: { inlines: [{ type: "text" as const, text: chunk2500 }] } },
                            { id: "b2", type: "paragraph" as const, data: { inlines: [{ type: "text" as const, text: chunk2500 }] } },
                            { id: "b3", type: "paragraph" as const, data: { inlines: [{ type: "text" as const, text: chunk2500 }] } },
                        ],
                    },
                })),
            },
        });

        const snapshot = await prepareWorkspaceSynthesis(deps, "ws-1", "model-1", 60_000);
        for (const source of snapshot.input.sources) {
            expect(source.includedCharacterCount).toBeLessThanOrEqual(workspaceLimits.maxSourceCharacters);
        }
        const total = snapshot.input.sources.reduce((sum, source) => sum + source.includedCharacterCount, 0);
        expect(total).toBeLessThanOrEqual(workspaceLimits.maxTotalCharacters);
        expect(snapshot.input.sources[0]).toMatchObject({
            includedCharacterCount: 5000,
            truncated: true,
            omitted: false,
            reason: "budget",
        });
    });

    it("fails fast with validation 400 error when bindings are empty or no usable content exists", async () => {
        const emptyBindingsDeps = makeDeps({
            workspaces: {
                readWorkspaceForPreparation: vi.fn(async () => ({
                    id: "ws-1",
                    title: "Empty",
                    description: "",
                    kind: "learning" as const,
                    bindings: [],
                })),
            },
        });
        await expect(prepareWorkspaceSynthesis(emptyBindingsDeps, "ws-1", "model-1", 60_000)).rejects.toMatchObject({
            code: "validation",
            message: expect.stringContaining("invalid_configuration"),
        });

        const noContentDeps = makeDeps({
            targetResolver: { expandBindingStoryIds: vi.fn(async () => ["s-1"]) },
            content: { structuredContent: vi.fn(async () => null) },
        });
        await expect(prepareWorkspaceSynthesis(noContentDeps, "ws-1", "model-1", 60_000)).rejects.toMatchObject({
            code: "validation",
            message: expect.stringContaining("invalid_configuration"),
        });
    });

    it.each<WorkspaceKind>(["dossier", "brief", "timeline", "learning"])(
        "builds tailored system prompt containing required E2E substrings for kind=%s",
        async (kind) => {
            const deps = makeDeps({
                workspaces: {
                    readWorkspaceForPreparation: vi.fn(async () => ({
                        id: "ws-1",
                        title: "W",
                        description: "",
                        kind,
                        bindings: [{ targetType: "story" as const, targetId: "s-1", isPrimaryAnchor: true }],
                    })),
                },
                targetResolver: { expandBindingStoryIds: vi.fn(async () => ["s-1"]) },
            });
            const snapshot = await prepareWorkspaceSynthesis(deps, "ws-1", "model-1", 60_000);
            expect(snapshot.budget.maxOutputTokens).toBe(6000);
            const system = snapshot.messages[0]?.content ?? "";
            expect(system).toContain('"headline"');
            expect(system).toContain("Only cite supplied source identities");
            expect(system).toContain(kind);
        },
    );

    it("builds dedicated custom HTML prompt and 12000 maxOutputTokens budget for kind=custom", async () => {
        const deps = makeDeps({
            workspaces: {
                readWorkspaceForPreparation: vi.fn(async () => ({
                    id: "ws-custom",
                    title: "Custom Interactive App",
                    description: "Explore claims interactively",
                    kind: "custom" as const,
                    bindings: [{ targetType: "story" as const, targetId: "s-1", isPrimaryAnchor: true }],
                })),
            },
            targetResolver: { expandBindingStoryIds: vi.fn(async () => ["s-1"]) },
        });
        const snapshot = await prepareWorkspaceSynthesis(deps, "ws-custom", "model-1", 60_000);
        expect(snapshot.workspaceKind).toBe("custom");
        expect(snapshot.budget.maxOutputTokens).toBe(12000);

        const system = snapshot.messages[0]?.content ?? "";
        expect(system).toContain('"headline"');
        expect(system).toContain('"summary"');
        expect(system).toContain('"html"');
        expect(system).toContain('"evidence"');
        expect(system).toContain("Only cite supplied source identities");
        expect(system).toContain("custom");
        expect(system).toContain("262144");

        expect(
            workspaceSynthesisWorkflowInputSchema.safeParse({
                ...snapshot,
                budget: { ...snapshot.budget, maxOutputTokens: 6000 },
            }).success,
        ).toBe(false);
        expect(
            workspaceSynthesisWorkflowInputSchema.safeParse({
                ...snapshot,
                workspaceKind: "dossier",
            }).success,
        ).toBe(false);
    });
});
