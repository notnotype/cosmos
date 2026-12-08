import { randomBytes } from "node:crypto";
import { access, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
    applyMigrations,
    assertLogsRedacted,
    createIsolatedStackRoot,
    createRssSource,
    databaseUrl,
    disposeIsolatedStack,
    environmentForStack,
    findAvailablePort,
    formatProcessFailure,
    isRecord,
    readString,
    readStructuredLogs,
    repositoryRoot,
    requestJson,
    spawnService,
    stopManagedProcess,
    waitForHttp,
    type IsolatedStackRoot,
    type ManagedProcess,
} from "../../../../scripts/e2e/helpers.js";

function withoutRequestId(value: unknown): unknown {
    if (!isRecord(value)) return value;
    const { requestId: _requestId, ...rest } = value;
    return rest;
}

async function startApiForStack(
    stack: IsolatedStackRoot,
    name: string,
    preferredPort: number,
    overrides: NodeJS.ProcessEnv,
): Promise<{ proc: ManagedProcess; baseUrl: string }> {
    const port = await findAvailablePort(preferredPort);
    const baseUrl = `http://127.0.0.1:${port}`;
    const env = environmentForStack(process.env, stack, {
        NODE_ENV: "test",
        COSMOS_API_HOST: "127.0.0.1",
        COSMOS_API_PORT: String(port),
        COSMOS_WORKSPACE_ROOT: repositoryRoot,
        COSMOS_WORKER_ADMIN_ENABLED: "false",
        ...overrides,
    });
    const proc = spawnService({
        name,
        command: process.env.NODE_BINARY?.trim() || "node",
        args: ["apps/backend/dist/entries/api.js"],
        cwd: repositoryRoot,
        env,
    });
    try {
        await waitForHttp(`${baseUrl}/readyz`, 200, 30_000);
        return { proc, baseUrl };
    } catch (error) {
        await stopManagedProcess(proc, "force").catch(() => undefined);
        throw new Error([
            error instanceof Error ? error.message : String(error),
            formatProcessFailure(proc),
        ].filter(Boolean).join("\n"));
    }
}

async function readWebhookSecretRef(dataRoot: string, planId: string): Promise<string> {
    const prisma = new PrismaClient({ datasources: { db: { url: databaseUrl(dataRoot) } } });
    try {
        const binding = await prisma.triggerBinding.findFirstOrThrow({
            where: { planId, kind: "webhook" },
        });
        expect(binding.secretRef).toBeTruthy();
        return binding.secretRef!;
    } finally {
        await prisma.$disconnect();
    }
}

describe("SecretStore at-rest encryption E2E (ADR-0036)", () => {
    it("encrypts webhook credentials with explicit COSMOS_SECRET_MASTER_KEY and fails closed as 404 on mismatched key", async () => {
        const stack = await createIsolatedStackRoot("secret-store-e2e-explicit");
        const keyA = randomBytes(32).toString("base64url");
        const keyB = randomBytes(32).toString("base64url");
        let activeApi: ManagedProcess | null = null;

        try {
            applyMigrations(stack.dataRoot);
            const firstStart = await startApiForStack(stack, "secret-store-e2e-api-1", 14320, {
                COSMOS_SECRET_MASTER_KEY: keyA,
                COSMOS_SECRET_MASTER_KEY_FILE: "",
            });
            activeApi = firstStart.proc;

            const source = await createRssSource({
                apiBaseUrl: firstStart.baseUrl,
                feedUrl: "http://127.0.0.1:9/fixture.xml",
                name: "SecretStore Explicit Key E2E",
                enabled: true,
                scheduleIntervalMs: 1_800_000,
            });
            const planId = readString(source, "planId");

            const created = await requestJson(
                `${firstStart.baseUrl}/api/v1/collection-plans/${encodeURIComponent(planId)}/webhook-entry`,
                { method: "POST" },
            );
            expect(created.status).toBe(201);
            const entryPath = readString(created.body, "entryPath");
            const credential = readString(created.body, "credential");

            const secretRef = await readWebhookSecretRef(stack.dataRoot, planId);
            const onDisk = await readFile(join(stack.dataRoot, "secrets", secretRef), "utf8");
            expect(onDisk.startsWith("cosmos-secret:v1:k")).toBe(true);
            expect(onDisk).not.toContain(credential);
            await expect(access(join(stack.dataRoot, "secret-master.key"))).rejects.toThrow();

            const accepted = await requestJson(`${firstStart.baseUrl}${entryPath}`, {
                method: "POST",
                headers: {
                    "x-cosmos-credential": credential,
                    "x-cosmos-event-id": "evt-explicit-ok",
                    "content-type": "application/json",
                },
                body: JSON.stringify({}),
            });
            expect(accepted.status).toBe(202);

            await stopManagedProcess(activeApi, "graceful");
            activeApi = null;

            const secondStart = await startApiForStack(stack, "secret-store-e2e-api-2", 14325, {
                COSMOS_SECRET_MASTER_KEY: keyB,
                COSMOS_SECRET_MASTER_KEY_FILE: "",
            });
            activeApi = secondStart.proc;

            const mismatched = await requestJson(`${secondStart.baseUrl}${entryPath}`, {
                method: "POST",
                headers: {
                    "x-cosmos-credential": credential,
                    "x-cosmos-event-id": "evt-explicit-mismatch",
                    "content-type": "application/json",
                },
                body: JSON.stringify({}),
            });
            const unknownEntry = await requestJson(`${secondStart.baseUrl}/hooks/collection-plans/no-such-entry`, {
                method: "POST",
                headers: {
                    "x-cosmos-credential": credential,
                    "x-cosmos-event-id": "evt-unknown",
                    "content-type": "application/json",
                },
                body: JSON.stringify({}),
            });

            expect(mismatched.status).toBe(404);
            expect(unknownEntry.status).toBe(404);
            expect(withoutRequestId(mismatched.body)).toEqual(withoutRequestId(unknownEntry.body));

            await stopManagedProcess(activeApi, "graceful");
            activeApi = null;

            const records = await readStructuredLogs(stack.logRoot);
            assertLogsRedacted(records);
            expect(records).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        level: "warn",
                        event: "collection_plan.webhook.secret_read_failed",
                        // @cosmos/logging 对含 `secret` 的字段名统一脱敏，确保不泄密。
                        secretRef: "[REDACTED]",
                        errorCode: "secret_key_mismatch",
                    }),
                ]),
            );
            const serializedLogs = JSON.stringify(records);
            expect(serializedLogs).not.toContain(credential);
            expect(serializedLogs).not.toContain(keyA);
            expect(serializedLogs).not.toContain(keyB);
        } finally {
            if (activeApi) {
                await stopManagedProcess(activeApi, "force").catch(() => undefined);
            }
            await disposeIsolatedStack(stack.root);
        }
    }, 90_000);

    it("fails fast on API and Worker startup when COSMOS_SECRET_MASTER_KEY is invalid", async () => {
        const stack = await createIsolatedStackRoot("secret-store-e2e-failfast");
        const invalidKey = "too-short";
        let apiProc: ManagedProcess | null = null;
        let workerProc: ManagedProcess | null = null;

        try {
            applyMigrations(stack.dataRoot);
            const apiPort = await findAvailablePort(14335);

            apiProc = spawnService({
                name: "secret-store-e2e-bad-api",
                command: process.env.NODE_BINARY?.trim() || "node",
                args: ["apps/backend/dist/entries/api.js"],
                cwd: repositoryRoot,
                env: environmentForStack(process.env, stack, {
                    NODE_ENV: "test",
                    COSMOS_API_HOST: "127.0.0.1",
                    COSMOS_API_PORT: String(apiPort),
                    COSMOS_WORKSPACE_ROOT: repositoryRoot,
                    COSMOS_WORKER_ADMIN_ENABLED: "false",
                    COSMOS_SECRET_MASTER_KEY: invalidKey,
                    COSMOS_SECRET_MASTER_KEY_FILE: "",
                }),
            });
            const apiExit = await apiProc.waitForExit(20_000);
            expect(apiExit.code).not.toBeNull();
            expect(apiExit.code).not.toBe(0);
            expect(`${apiProc.stdout}\n${apiProc.stderr}`).not.toContain(invalidKey);

            workerProc = spawnService({
                name: "secret-store-e2e-bad-worker",
                command: process.env.NODE_BINARY?.trim() || "node",
                args: ["apps/backend/dist/entries/worker.js"],
                cwd: repositoryRoot,
                env: environmentForStack(process.env, stack, {
                    NODE_ENV: "test",
                    COSMOS_WORKSPACE_ROOT: repositoryRoot,
                    COSMOS_WORKER_ADMIN_ENABLED: "false",
                    COSMOS_SECRET_MASTER_KEY: invalidKey,
                    COSMOS_SECRET_MASTER_KEY_FILE: "",
                }),
            });
            const workerExit = await workerProc.waitForExit(20_000);
            expect(workerExit.code).not.toBeNull();
            expect(workerExit.code).not.toBe(0);
            expect(`${workerProc.stdout}\n${workerProc.stderr}`).not.toContain(invalidKey);

            const records = await readStructuredLogs(stack.logRoot);
            assertLogsRedacted(records);
            expect(JSON.stringify(records)).not.toContain(invalidKey);
        } finally {
            if (apiProc) {
                await stopManagedProcess(apiProc, "force").catch(() => undefined);
            }
            if (workerProc) {
                await stopManagedProcess(workerProc, "force").catch(() => undefined);
            }
            await disposeIsolatedStack(stack.root);
        }
    }, 60_000);

    it("auto-generates secret-master.key outside secrets/ when master key env vars are unset", async () => {
        const stack = await createIsolatedStackRoot("secret-store-e2e-local");
        let activeApi: ManagedProcess | null = null;

        try {
            applyMigrations(stack.dataRoot);
            const started = await startApiForStack(stack, "secret-store-e2e-local-api", 14345, {
                COSMOS_SECRET_MASTER_KEY: "",
                COSMOS_SECRET_MASTER_KEY_FILE: "",
            });
            activeApi = started.proc;

            const source = await createRssSource({
                apiBaseUrl: started.baseUrl,
                feedUrl: "http://127.0.0.1:9/fixture.xml",
                name: "SecretStore Local Key E2E",
                enabled: true,
                scheduleIntervalMs: 1_800_000,
            });
            const planId = readString(source, "planId");

            const created = await requestJson(
                `${started.baseUrl}/api/v1/collection-plans/${encodeURIComponent(planId)}/webhook-entry`,
                { method: "POST" },
            );
            expect(created.status).toBe(201);
            const entryPath = readString(created.body, "entryPath");
            const credential = readString(created.body, "credential");

            const localMasterKey = (await readFile(join(stack.dataRoot, "secret-master.key"), "utf8")).trim();
            expect(localMasterKey.length).toBeGreaterThanOrEqual(43);

            const secretDirEntries = await readdir(join(stack.dataRoot, "secrets"));
            expect(secretDirEntries).not.toContain("secret-master.key");

            const secretRef = await readWebhookSecretRef(stack.dataRoot, planId);
            const onDisk = await readFile(join(stack.dataRoot, "secrets", secretRef), "utf8");
            expect(onDisk.startsWith("cosmos-secret:v1:k")).toBe(true);
            expect(onDisk).not.toContain(credential);

            const accepted = await requestJson(`${started.baseUrl}${entryPath}`, {
                method: "POST",
                headers: {
                    "x-cosmos-credential": credential,
                    "x-cosmos-event-id": "evt-local-ok",
                    "content-type": "application/json",
                },
                body: JSON.stringify({}),
            });
            expect(accepted.status).toBe(202);

            await stopManagedProcess(activeApi, "graceful");
            activeApi = null;

            const records = await readStructuredLogs(stack.logRoot);
            assertLogsRedacted(records);
            expect(records).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        level: "info",
                        event: "secret_store.master_key.generated",
                        source: "local_file",
                    }),
                ]),
            );
            const serializedLogs = JSON.stringify(records);
            expect(serializedLogs).not.toContain(credential);
            expect(serializedLogs).not.toContain(localMasterKey);
        } finally {
            if (activeApi) {
                await stopManagedProcess(activeApi, "force").catch(() => undefined);
            }
            await disposeIsolatedStack(stack.root);
        }
    }, 60_000);
});
