import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import {
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    topicDetailSchema,
    workspaceDetailSchema,
    workspaceRevisionDetailSchema,
} from "@cosmos/api-views";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createControlledRssServer, type ControlledRssServer } from "../../../../scripts/e2e/controlled-rss.js";
import {
    applyMigrations,
    assertLogsRedacted,
    createIsolatedStackRoot,
    createRssSource,
    delay,
    disposeIsolatedStack,
    environmentForStack,
    findAvailablePort,
    formatProcessFailure,
    isRecord,
    readStructuredLogs,
    repositoryRoot,
    requestJson,
    spawnService,
    stopManagedProcess,
    waitForCondition,
    waitForHttp,
    type IsolatedStackRoot,
    type ManagedProcess,
} from "../../../../scripts/e2e/helpers.js";

let stack: IsolatedStackRoot;
let api: ManagedProcess;
let worker: ManagedProcess;
let apiBaseUrl: string;
let rss: ControlledRssServer;

function jsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
        "content-type": "application/json",
        origin: apiBaseUrl,
        "idempotency-key": randomUUID(),
        ...extra,
    };
}

function readString(value: unknown, key: string): string {
    if (!isRecord(value) || typeof value[key] !== "string" || value[key].length === 0) {
        throw new Error(`Expected non-empty string field "${key}".`);
    }
    return value[key];
}

beforeAll(async () => {
    stack = await createIsolatedStackRoot("workspace-scheduling-e2e");
    const fixtureXml = await readFile(new URL("../fixtures/rss/basic.xml", import.meta.url), "utf8");
    rss = await createControlledRssServer(fixtureXml);
    rss.release();
    applyMigrations(stack.dataRoot);

    const apiPort = await findAvailablePort(14410);
    apiBaseUrl = `http://127.0.0.1:${apiPort}`;
    const environment = environmentForStack(process.env, stack, {
        NODE_ENV: "test",
        COSMOS_API_HOST: "127.0.0.1",
        COSMOS_API_PORT: String(apiPort),
        COSMOS_ALLOWED_ORIGIN: apiBaseUrl,
        COSMOS_MODEL_CONFIGURATION_AUTHORITIES: `127.0.0.1:${apiPort}`,
        COSMOS_WORKSPACE_ROOT: repositoryRoot,
        COSMOS_WORKER_ADMIN_ENABLED: "false",
        COSMOS_WORKER_POLL_MS: "50",
        COSMOS_WORKER_LEASE_MS: "30000",
        COSMOS_WORKER_SHUTDOWN_DEADLINE_MS: "5000",
        COSMOS_WORKER_ID: "workspace-scheduling-e2e-worker",
    });

    api = spawnService({
        name: "workspace-scheduling-e2e-api",
        command: process.env.NODE_BINARY?.trim() || "node",
        args: ["apps/backend/dist/entries/api.js"],
        cwd: repositoryRoot,
        env: environment,
    });
    worker = spawnService({
        name: "workspace-scheduling-e2e-worker",
        command: process.env.NODE_BINARY?.trim() || "node",
        args: ["--import", "./scripts/e2e/story-agent-fetch-fixture.mjs", "apps/backend/dist/entries/worker.js"],
        cwd: repositoryRoot,
        env: environment,
    });

    try {
        await waitForHttp(`${apiBaseUrl}/readyz`, 200, 30_000);
        await waitForCondition("workspace schedule Worker heartbeat ready", async () => {
            if (worker.child.exitCode !== null || worker.child.signalCode !== null) {
                throw new Error(formatProcessFailure(worker));
            }
            const health = await requestJson(`${apiBaseUrl}/api/v1/health`);
            return health.status === 200
                && isRecord(health.body)
                && health.body.workerStatus === "ready";
        }, 30_000, 100);
    } catch (error) {
        await stopManagedProcess(worker, "force").catch(() => undefined);
        await stopManagedProcess(api, "force").catch(() => undefined);
        await rss.close().catch(() => undefined);
        throw new Error([
            error instanceof Error ? error.message : String(error),
            api ? formatProcessFailure(api) : "",
            worker ? formatProcessFailure(worker) : "",
        ].filter(Boolean).join("\n"));
    }
}, 120_000);

afterAll(async () => {
    await stopManagedProcess(worker, "graceful").catch(() => undefined);
    await stopManagedProcess(api, "graceful").catch(() => undefined);
    await rss?.close().catch(() => undefined);
    if (stack) {
        const records = await readStructuredLogs(stack.logRoot).catch(() => []);
        assertLogsRedacted(records);
        await disposeIsolatedStack(stack.root);
    }
}, 120_000);

describe("workspace auto-refresh scheduling E2E", () => {
    it("automatically refreshes on schedule, skips when up_to_date with onlyWhenStale, refreshes on stale, and refreshes unconditionally when onlyWhenStale is false", async () => {
        // 1. Register synthetic model provider + model and set as system default.
        const providerResponse = await requestJson(`${apiBaseUrl}/api/v1/model-providers`, {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
                name: "Synthetic Workspace Schedule Provider",
                api: "openai-completions",
                baseUrl: "https://story-agent.e2e.invalid/v1",
                apiKey: "e2e-synthetic-key",
            }),
        });
        expect(providerResponse.status).toBe(201);
        const provider = modelProviderSnapshotSchema.parse(providerResponse.body);

        const modelResponse = await requestJson(
            `${apiBaseUrl}/api/v1/model-providers/${encodeURIComponent(provider.id)}/models`,
            {
                method: "POST",
                headers: jsonHeaders(),
                body: JSON.stringify({
                    modelId: "synthetic-workspace",
                    name: "Synthetic Workspace Schedule Model",
                    contextWindow: 4096,
                    maxOutputTokens: 512,
                    inputPricePerMillion: 1,
                    outputPricePerMillion: 2,
                    cacheWritePricePerMillion: 0,
                    cacheReadPricePerMillion: 0,
                    currency: "USD",
                }),
            },
        );
        expect(modelResponse.status).toBe(201);
        const model = configuredModelSnapshotSchema.parse(modelResponse.body);

        const configResponse = await requestJson(`${apiBaseUrl}/api/v1/system/config`, {
            method: "PUT",
            headers: jsonHeaders(),
            body: JSON.stringify({ defaultModelId: model.id }),
        });
        expect(configResponse.status).toBe(200);

        // 2. Create controlled RSS source and ingest once to produce stories.
        const source = await createRssSource({
            apiBaseUrl,
            feedUrl: rss.url,
            name: "Workspace Schedule RSS",
            enabled: true,
        });
        const sourceId = readString(source, "id");
        const ingestRun = await requestJson(`${apiBaseUrl}/api/v1/sources/${encodeURIComponent(sourceId)}/runs`, {
            method: "POST",
            headers: jsonHeaders(),
        });
        expect(ingestRun.status).toBe(201);

        let storyIds: string[] = [];
        await waitForCondition("at least 2 ingested stories", async () => {
            const response = await requestJson(`${apiBaseUrl}/api/v1/feed?limit=20`);
            if (response.status !== 200 || !isRecord(response.body) || !Array.isArray(response.body.items)) {
                return false;
            }
            const ids = [...new Set(
                response.body.items
                    .map((item) => (isRecord(item) && typeof item.storyId === "string" ? item.storyId : null))
                    .filter((id): id is string => id !== null),
            )];
            if (ids.length < 2) return false;
            storyIds = ids;
            return true;
        }, 60_000, 200);

        const [story1Id, story2Id] = storyIds;
        expect(story1Id).toBeTruthy();
        expect(story2Id).toBeTruthy();

        // Create a Topic seeded with Story 1.
        const topicResponse = await requestJson(`${apiBaseUrl}/api/v1/topics`, {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
                title: "Auto Refresh Topic",
                purpose: "Verify scheduled workspace synthesis",
                seedStoryId: story1Id,
            }),
        });
        expect(topicResponse.status).toBe(201);
        const topicId = topicDetailSchema.parse(topicResponse.body).topic.id;

        // 3. Create Workspace bound to the Topic with refreshPolicy enabled (onlyWhenStale: true),
        //    plus user notes and checklist items.
        const createWorkspaceResponse = await requestJson(`${apiBaseUrl}/api/v1/workspaces`, {
            method: "POST",
            headers: jsonHeaders(),
            body: JSON.stringify({
                title: "Scheduled Workspace E2E",
                description: "Auto-refreshed workspace verification",
                kind: "dossier",
                bindings: [{ targetType: "topic", targetId: topicId, isPrimaryAnchor: true }],
                refreshPolicy: { enabled: true, intervalMs: 1_500, onlyWhenStale: true },
            }),
        });
        expect(createWorkspaceResponse.status).toBe(201);
        const createdWorkspace = workspaceDetailSchema.parse(createWorkspaceResponse.body);
        expect(createdWorkspace.freshness).toBe("never_generated");
        expect(createdWorkspace.refreshPolicy).toEqual({
            enabled: true,
            intervalMs: 1_500,
            onlyWhenStale: true,
        });

        const checklistUpdatedAt = new Date().toISOString();
        const notesText = "定时自动刷新不得覆盖用户笔记与跟踪清单。";
        const interactionResponse = await requestJson(
            `${apiBaseUrl}/api/v1/workspaces/${encodeURIComponent(createdWorkspace.id)}/interaction-state`,
            {
                method: "PUT",
                headers: jsonHeaders(),
                body: JSON.stringify({
                    expectedRevision: createdWorkspace.interactionState.revision,
                    notes: notesText,
                    checklist: [{ id: "chk-1", text: "核对自动刷新版本", done: true, updatedAt: checklistUpdatedAt }],
                }),
            },
        );
        expect(interactionResponse.status).toBe(200);

        const fetchWorkspace = async () => {
            const response = await requestJson(
                `${apiBaseUrl}/api/v1/workspaces/${encodeURIComponent(createdWorkspace.id)}`,
            );
            expect(response.status).toBe(200);
            return workspaceDetailSchema.parse(response.body);
        };

        // 4. Without calling manual generate, wait for Worker to publish Revision 1.
        let rev1Workspace = createdWorkspace;
        await waitForCondition("scheduled workspace Revision 1 published", async () => {
            rev1Workspace = await fetchWorkspace();
            return rev1Workspace.latestRevision?.revision === 1
                && rev1Workspace.freshness === "up_to_date"
                && rev1Workspace.activeGeneration === null;
        }, 45_000, 200);
        expect(rev1Workspace.latestRevision?.headline).toBe("Synthetic workspace report");

        // 5. Wait longer than one interval (> 2.3s) and verify onlyWhenStale skips while up_to_date.
        await delay(2_300);
        const afterIdleWait = await fetchWorkspace();
        expect(afterIdleWait.latestRevision?.revision).toBe(1);
        expect(afterIdleWait.freshness).toBe("up_to_date");
        expect(afterIdleWait.activeGeneration).toBeNull();

        // 6. Add Story 2 to the Topic so workspace becomes stale -> Worker publishes Revision 2.
        const addMemberResponse = await requestJson(
            `${apiBaseUrl}/api/v1/topics/${encodeURIComponent(topicId)}/members`,
            {
                method: "POST",
                headers: jsonHeaders(),
                body: JSON.stringify({
                    storyId: story2Id,
                    role: "core",
                }),
            },
        );
        expect(addMemberResponse.status).toBe(201);

        let rev2Workspace = afterIdleWait;
        await waitForCondition("scheduled workspace Revision 2 published after topic update", async () => {
            rev2Workspace = await fetchWorkspace();
            return rev2Workspace.latestRevision?.revision === 2
                && rev2Workspace.freshness === "up_to_date"
                && rev2Workspace.activeGeneration === null;
        }, 45_000, 200);

        // Verify Revision 1 remains readable and interaction state is preserved.
        const rev1Response = await requestJson(
            `${apiBaseUrl}/api/v1/workspaces/${encodeURIComponent(createdWorkspace.id)}/revisions/1`,
        );
        expect(rev1Response.status).toBe(200);
        const rev1Detail = workspaceRevisionDetailSchema.parse(rev1Response.body);
        expect(rev1Detail.revision).toBe(1);
        expect(rev2Workspace.interactionState.notes).toBe(notesText);
        expect(rev2Workspace.interactionState.checklist).toHaveLength(1);
        expect(rev2Workspace.interactionState.checklist[0]?.done).toBe(true);

        // 7. Set onlyWhenStale: false -> Worker publishes Revision 3 even while up_to_date.
        const patchPolicyResponse = await requestJson(
            `${apiBaseUrl}/api/v1/workspaces/${encodeURIComponent(createdWorkspace.id)}`,
            {
                method: "PATCH",
                headers: jsonHeaders(),
                body: JSON.stringify({
                    expectedRevision: rev2Workspace.revision,
                    refreshPolicy: { enabled: true, intervalMs: 1_500, onlyWhenStale: false },
                }),
            },
        );
        expect(patchPolicyResponse.status).toBe(200);

        let rev3Workspace = rev2Workspace;
        await waitForCondition("scheduled workspace Revision 3 published unconditionally", async () => {
            rev3Workspace = await fetchWorkspace();
            return rev3Workspace.latestRevision?.revision === 3
                && rev3Workspace.activeGeneration === null;
        }, 45_000, 200);
        expect(rev3Workspace.refreshPolicy).toEqual({
            enabled: true,
            intervalMs: 1_500,
            onlyWhenStale: false,
        });

        // 8. Verify structured logs include workspace.refresh.queued and pass redaction checks.
        let records: readonly Record<string, unknown>[] = [];
        await waitForCondition("workspace.refresh.queued structured log", async () => {
            records = await readStructuredLogs(stack.logRoot);
            return records.some((record) =>
                record.event === "workspace.refresh.queued"
                && record.workspaceId === createdWorkspace.id
                && record.triggerKind === "schedule",
            );
        }, 15_000, 100);
        assertLogsRedacted(records);
    }, 120_000);
});
