import { describe, expect, it } from "vitest";
import { HttpCosmosClient, normalizeReportInput } from "../../src/index.js";

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
    });
}

const now = "2026-12-02T00:00:00.000Z";
const sectionsResult = normalizeReportInput({
    headline: "综合专题报告",
    sections: [
        {
            heading: "核心事实",
            kind: "fact",
            blocks: [{ type: "paragraph", data: { inlines: [{ type: "text", text: "事实正文" }] } }],
            evidence: [{ entryId: "e-1", entryRevisionId: "er-1", representationVersion: 1, blockId: "b1" }],
        },
    ],
});
if (!sectionsResult.success) {
    throw new Error("Invalid report fixture");
}

const revisionSummary = {
    id: "ws-rev-1",
    revision: 1,
    headline: "综合专题报告",
    producer: "agent",
    producerVersion: "1",
    provider: "openai",
    model: "gpt-5",
    workflowRunId: "run-1",
    createdAt: now,
};

const revisionDetail = {
    ...revisionSummary,
    sections: sectionsResult.data.sections,
    input: {
        bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
        stories: [{ storyId: "story-1", storyRevisionId: "sr-1", title: "Story 1" }],
        sources: [
            {
                storyId: "story-1",
                storyRevisionId: "sr-1",
                entryId: "e-1",
                entryRevisionId: "er-1",
                representationVersion: 1,
                blockIds: ["b1"],
                includedCharacterCount: 240,
                truncated: false,
                omitted: false,
                reason: null,
            },
        ],
        omittedStoryCount: 0,
        omittedSourceCount: 0,
    },
};

const workspaceSummary = {
    id: "ws-1",
    title: "专题 A",
    description: "说明",
    kind: "dossier",
    revision: 1,
    bindingCount: 1,
    freshness: "up_to_date",
    refreshPolicy: null,
    latestRevision: revisionSummary,
    activeGeneration: null,
    createdAt: now,
    updatedAt: now,
};

const interactionState = {
    workspaceId: "ws-1",
    schemaVersion: 1,
    revision: 2,
    notes: "用户笔记",
    checklist: [{ id: "c-1", text: "核对出处", done: true, updatedAt: now }],
    updatedAt: now,
};

const workspaceDetail = {
    ...workspaceSummary,
    bindings: [
        {
            id: "b-1",
            targetType: "topic",
            targetId: "topic-1",
            isPrimaryAnchor: true,
            position: 0,
            targetTitle: "Topic 1",
            targetAvailable: true,
            createdAt: now,
        },
    ],
    currentRevision: revisionDetail,
    revisions: [revisionSummary],
    interactionState,
};

const generation = {
    runId: "run-2",
    workspaceId: "ws-1",
    status: "queued",
    modelId: "model-1",
    publishedRevision: null,
    provider: null,
    model: null,
    errorCode: null,
    createdAt: now,
    updatedAt: now,
};

describe("HttpCosmosClient Workspaces", () => {
    it("covers list, CRUD, bindings, interaction state, generation lifecycle, and revision routes", async () => {
        const calls: Array<{ url: string; method: string; headers?: HeadersInit; body?: unknown }> = [];
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310",
            fetch: async (input, init) => {
                const url = String(input);
                const method = init?.method ?? "GET";
                const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
                calls.push({ url, method, headers: init?.headers, body: parsedBody });

                if (url.endsWith("/workspaces?limit=20&kind=dossier") || url.endsWith("/workspaces")) {
                    if (method === "GET") {
                        return jsonResponse({ items: [workspaceSummary] });
                    }
                    if (method === "POST") {
                        return jsonResponse(workspaceDetail, 201);
                    }
                }
                if (url.endsWith("/workspaces/ws%2F1/removals")) {
                    return jsonResponse({ ok: true, workspaceId: "ws/1" });
                }
                if (url.endsWith("/workspaces/ws%2F1/interaction-state")) {
                    return jsonResponse(interactionState);
                }
                if (url.endsWith("/workspaces/ws%2F1/generations/run%2F2/cancellations")) {
                    return jsonResponse({ ...generation, status: "cancelled" });
                }
                if (url.endsWith("/workspaces/ws%2F1/generations/run%2F2")) {
                    return jsonResponse({ ...generation, status: "running" });
                }
                if (url.endsWith("/workspaces/ws%2F1/generations")) {
                    return jsonResponse(generation, 202);
                }
                if (url.endsWith("/workspaces/ws%2F1/revisions/1")) {
                    return jsonResponse(revisionDetail);
                }
                if (url.endsWith("/workspaces/ws%2F1/bindings") || url.endsWith("/workspaces/ws%2F1")) {
                    return jsonResponse(workspaceDetail);
                }
                throw new Error(`Unexpected request: ${method} ${url}`);
            },
        });

        const list = await client.listWorkspaces({ limit: 20, kind: "dossier" });
        expect(list.items).toHaveLength(1);

        const created = await client.createWorkspace({
            title: "专题 A",
            description: "说明",
            kind: "dossier",
            bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
        });
        expect(created.id).toBe("ws-1");

        await client.getWorkspace("ws/1");
        await client.updateWorkspace("ws/1", { expectedRevision: 1, title: "新标题" });
        await client.replaceWorkspaceBindings("ws/1", {
            expectedRevision: 1,
            bindings: [{ targetType: "story", targetId: "story-1" }],
        });
        const updatedInteraction = await client.updateWorkspaceInteractionState("ws/1", {
            expectedRevision: 1,
            notes: "用户笔记",
            checklist: interactionState.checklist,
        });
        expect(updatedInteraction.revision).toBe(2);

        const enqueued = await client.enqueueWorkspaceGeneration("ws/1", { modelId: "model-1" }, "idem-key-1");
        expect(enqueued.status).toBe("queued");

        const polled = await client.getWorkspaceGeneration("ws/1", "run/2");
        expect(polled.status).toBe("running");

        const cancelled = await client.cancelWorkspaceGeneration("ws/1", "run/2");
        expect(cancelled.status).toBe("cancelled");

        const rev = await client.getWorkspaceRevision("ws/1", 1);
        expect(rev.revision).toBe(1);

        const ack = await client.deleteWorkspace("ws/1");
        expect(ack).toEqual({ ok: true, workspaceId: "ws/1" });

        expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
            "GET http://localhost:4310/api/v1/workspaces?limit=20&kind=dossier",
            "POST http://localhost:4310/api/v1/workspaces",
            "GET http://localhost:4310/api/v1/workspaces/ws%2F1",
            "PATCH http://localhost:4310/api/v1/workspaces/ws%2F1",
            "PUT http://localhost:4310/api/v1/workspaces/ws%2F1/bindings",
            "PUT http://localhost:4310/api/v1/workspaces/ws%2F1/interaction-state",
            "POST http://localhost:4310/api/v1/workspaces/ws%2F1/generations",
            "GET http://localhost:4310/api/v1/workspaces/ws%2F1/generations/run%2F2",
            "POST http://localhost:4310/api/v1/workspaces/ws%2F1/generations/run%2F2/cancellations",
            "GET http://localhost:4310/api/v1/workspaces/ws%2F1/revisions/1",
            "POST http://localhost:4310/api/v1/workspaces/ws%2F1/removals",
        ]);
        expect(calls[6]?.headers).toMatchObject({ "Idempotency-Key": "idem-key-1" });
    });

    it("validates idempotencyKey and revision before making network requests", async () => {
        let called = false;
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310",
            fetch: async () => {
                called = true;
                return jsonResponse({});
            },
        });

        await expect(client.enqueueWorkspaceGeneration("ws-1", {}, "   ")).rejects.toBeInstanceOf(RangeError);
        await expect(client.getWorkspaceRevision("ws-1", 0)).rejects.toBeInstanceOf(RangeError);
        expect(called).toBe(false);
    });

    it("sends refreshPolicy payload on updateWorkspace", async () => {
        const bodies: unknown[] = [];
        const policy = { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true };
        const client = new HttpCosmosClient({
            baseUrl: "http://localhost:4310",
            fetch: async (_input, init) => {
                bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
                return jsonResponse({ ...workspaceDetail, refreshPolicy: policy });
            },
        });

        const updated = await client.updateWorkspace("ws-1", {
            expectedRevision: 1,
            refreshPolicy: policy,
        });
        expect(updated.refreshPolicy).toEqual(policy);
        expect(bodies).toEqual([{ expectedRevision: 1, refreshPolicy: policy }]);
    });
});
