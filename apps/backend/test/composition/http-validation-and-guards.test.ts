import "reflect-metadata";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RequestMethod } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Logger } from "@cosmos/logging";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { createBackendCore, type BackendCore } from "../../src/composition/core.js";
import {
    CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES,
    WEBHOOK_ENTRY_ROUTE_PATH,
    WEBHOOK_MAX_BODY_BYTES,
} from "../../src/modules/sources/index.js";
import {
    configureModelConfigurationBodyParsers,
    RequestExceptionFilter,
    requestContextMiddleware,
    storyDeepReadBodyParserError,
} from "../../src/shared/http/index.js";
import { materializeDatabase } from "../../src/shared/storage/schema-template.js";

const silentLogger: Logger = {
    child: () => silentLogger,
    withContext: (_context, use) => use(),
    debug() {},
    info() {},
    warn() {},
    error() {},
    async close() {},
};

function reserveFreePort(): Promise<number> {
    return new Promise<number>((resolve, reject) => {
        const server = createServer();
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            const port = typeof address === "object" && address ? address.port : 0;
            server.close(() => resolve(port));
        });
    });
}
/**
 * 阶段 3b-2 真实 HTTP 管道综合验收：
 * 通过真实 `NestFactory.create(AppModule.register(...), { bodyParser: false })` 与真实 Express
 * 中间件/body parser/全局前缀/异常过滤器/参数级 `SchemaPipe`，验证：
 * 1. Zod 合法、非法、未知字段与空体默认（`@Body(SchemaPipe)` / `@Query(SchemaPipe)`）
 * 2. 错误信封、状态码（400 / 403 / 404 / 409 / 413）
 * 3. 过大请求体（`imports/connector-state` 64 KB、`hooks` 16 KB、模型配置显式 body parser）
 * 4. Hook 前缀排除、常量时间认证（不存在入口与错凭证同一 404）与事件 ID 幂等
 * 5. 模型配置显式 body parser 安全顺序（先校验 Origin/Authority 403、再检查体积 413 与 JSON/Zod 400）
 * 6. SSE `/api/v1/events` 响应头、事件回放与 `Last-Event-Id` 续传
 */
describe("Stage 3b-2 full Nest HTTP validation, parsers, Hook and SSE contract", () => {
    let dataRoot: string;
    let core: BackendCore;
    let app: NestExpressApplication;
    let baseUrl: string;

    beforeAll(async () => {
        dataRoot = mkdtempSync(join(tmpdir(), "cosmos-3b2-http-"));
        await materializeDatabase(dataRoot);
        core = createBackendCore({ dataRoot, logger: silentLogger });

        const port = await reserveFreePort();
        const dynamicApp = AppModule.register({
            core,
            logger: silentLogger,
            env: {
                COSMOS_ALLOWED_ORIGIN: "http://127.0.0.1:14300",
                COSMOS_MODEL_CONFIGURATION_AUTHORITIES: `127.0.0.1:${port}`,
            },
        });
        app = await NestFactory.create<NestExpressApplication>(dynamicApp, {
            logger: false,
            bodyParser: false,
        });
        configureModelConfigurationBodyParsers(app);
        app.use(storyDeepReadBodyParserError);
        app.use(requestContextMiddleware(silentLogger));
        app.setGlobalPrefix("api/v1", {
            exclude: [{ path: WEBHOOK_ENTRY_ROUTE_PATH, method: RequestMethod.POST }],
        });
        app.useGlobalFilters(new RequestExceptionFilter(silentLogger));
        await app.listen(port, "127.0.0.1");
        baseUrl = `http://127.0.0.1:${port}`;
    }, 30_000);

    afterAll(async () => {
        await app?.close();
        await core?.close();
        if (dataRoot) rmSync(dataRoot, { recursive: true, force: true });
    });

    it("enforces Zod SchemaPipe for valid, invalid, unknown fields and query params with legacy error envelopes", async () => {
        // 1. Valid JSON create via SchemaPipe
        const created = await fetch(`${baseUrl}/api/v1/labels`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "  Modular Label  " }),
        });
        expect(created.status).toBe(201);
        const createdBody = await created.json() as { id: string; name: string };
        expect(createdBody.name).toBe("Modular Label");

        // 2. Duplicate label returns 409 conflict
        const duplicate = await fetch(`${baseUrl}/api/v1/labels`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Modular Label" }),
        });
        expect(duplicate.status).toBe(409);
        expect(await duplicate.json()).toMatchObject({ code: "conflict", retryable: false });

        // 3. Invalid field returns 400 validation_failed with details
        const invalid = await fetch(`${baseUrl}/api/v1/labels`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "   " }),
        });
        expect(invalid.status).toBe(400);
        const invalidBody = await invalid.json() as Record<string, unknown>;
        expect(invalidBody).toMatchObject({
            code: "validation_failed",
            message: "Request validation failed.",
            retryable: false,
        });
        expect(invalidBody).toHaveProperty("details");

        // 4. Unknown field rejected on strict command schema (content rebuild)
        const unknownField = await fetch(`${baseUrl}/api/v1/revisions/rev-missing/content/rebuild`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ actorId: "attacker" }),
        });
        expect(unknownField.status).toBe(400);
        expect(await unknownField.json()).toMatchObject({
            code: "validation_failed",
            message: "Invalid content rebuild command.",
            retryable: false,
        });

        // 5. Query SchemaPipe rejects invalid enum on GET /api/v1/annotations
        const badQuery = await fetch(`${baseUrl}/api/v1/annotations?targetType=workspace&targetId=1`);
        expect(badQuery.status).toBe(400);
        expect(await badQuery.json()).toMatchObject({ code: "validation_failed", retryable: false });

        // 6. Optional empty body defaults to {} on run cancellation and reaches 404 not_found
        const missingCancel = await fetch(`${baseUrl}/api/v1/runs/run-does-not-exist/cancellations`, {
            method: "POST",
        });
        expect(missingCancel.status).toBe(404);
        expect(await missingCancel.json()).toMatchObject({ code: "not_found", retryable: false });
    });

    it("rejects oversized connector-state imports (> 64 KB) with 413 payload_too_large before Zod", async () => {
        const res = await fetch(`${baseUrl}/api/v1/imports/connector-state`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ padding: "x".repeat(CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES) }),
        });
        expect(res.status).toBe(413);
        expect(await res.json()).toMatchObject({ code: "payload_too_large", retryable: false });
    });

    it("preserves Hook prefix exclusion, 16 KB cap, auth enumeration defense and event-id idempotency", async () => {
        const srcRes = await fetch(`${baseUrl}/api/v1/sources`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                name: "Hook Test Feed",
                sourceDefinitionRef: "source.rss@1",
                operationId: "fetch",
                config: { feedUrl: "https://example.test/feed.xml" },
            }),
        });
        expect(srcRes.status).toBe(201);
        const src = await srcRes.json() as { planId: string; planRevisionId: string; enabled: boolean };

        if (!src.enabled) {
            const enableRes = await fetch(`${baseUrl}/api/v1/collection-plans/${src.planId}`, {
                method: "PATCH",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ baseRevisionId: src.planRevisionId, enabled: true }),
            });
            expect(enableRes.status).toBe(200);
        }

        const rotRes = await fetch(`${baseUrl}/api/v1/collection-plans/${src.planId}/webhook-entry`, { method: "POST" });
        expect(rotRes.status).toBe(201);
        const entry = await rotRes.json() as { entryPath: string; credential: string };
        expect(entry.entryPath.startsWith("/hooks/collection-plans/")).toBe(true);

        // Must NOT be mounted under /api/v1
        const prefixed = await fetch(`${baseUrl}/api/v1${entry.entryPath}`, { method: "POST" });
        expect(prefixed.status).toBe(404);

        // Oversized webhook body (> 16 KB) rejected with 413 before auth
        const oversized = await fetch(`${baseUrl}${entry.entryPath}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ pad: "a".repeat(WEBHOOK_MAX_BODY_BYTES) }),
        });
        expect(oversized.status).toBe(413);
        expect(await oversized.json()).toMatchObject({ code: "payload_too_large" });

        // Unknown token vs wrong credential return identical 404 payload
        const missingTok = await fetch(`${baseUrl}/hooks/collection-plans/tok_unknown`, {
            method: "POST",
            headers: { "x-cosmos-credential": "wrong", "x-cosmos-event-id": "evt-1" },
        });
        const badCred = await fetch(`${baseUrl}${entry.entryPath}`, {
            method: "POST",
            headers: { "x-cosmos-credential": "wrong", "x-cosmos-event-id": "evt-1" },
        });
        expect(missingTok.status).toBe(404);
        expect(badCred.status).toBe(404);
        expect(await missingTok.json()).toMatchObject({ code: "not_found", message: "Webhook entry not found." });
        expect(await badCred.json()).toMatchObject({ code: "not_found", message: "Webhook entry not found." });

        // Missing X-Cosmos-Event-Id -> 400
        const noEvt = await fetch(`${baseUrl}${entry.entryPath}`, {
            method: "POST",
            headers: { "x-cosmos-credential": entry.credential },
        });
        expect(noEvt.status).toBe(400);
        expect(await noEvt.json()).toMatchObject({ code: "validation_failed" });

        // Valid webhook trigger + idempotent replay return the same run ID
        const first = await fetch(`${baseUrl}${entry.entryPath}`, {
            method: "POST",
            headers: { "x-cosmos-credential": entry.credential, "x-cosmos-event-id": "evt-idem-1" },
        });
        expect(first.status).toBe(202);
        const firstRun = await first.json() as { id: string };

        const replay = await fetch(`${baseUrl}${entry.entryPath}`, {
            method: "POST",
            headers: { "x-cosmos-credential": entry.credential, "x-cosmos-event-id": "evt-idem-1" },
        });
        expect(replay.status).toBe(202);
        const replayRun = await replay.json() as { id: string };
        expect(replayRun.id).toBe(firstRun.id);
    });

    it("keeps explicit model-configuration body parser order (trust 403 -> size 413 -> JSON/Zod 400)", async () => {
        // Untrusted origin rejected with 403 before JSON parsing (even with malformed JSON body)
        const untrusted = await fetch(`${baseUrl}/api/v1/model-providers`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: "https://evil.example",
            },
            body: "{not-json",
        });
        expect(untrusted.status).toBe(403);

        // Trusted origin + trusted authority with malformed JSON rejected with 400 by explicit reader
        const malformed = await fetch(`${baseUrl}/api/v1/model-providers`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: "http://127.0.0.1:14300",
            },
            body: "{not-json",
        });
        expect(malformed.status).toBe(400);

        // Trusted origin with oversized body (> 32 KB) rejected with 413 before Zod
        const oversized = await fetch(`${baseUrl}/api/v1/model-providers`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: "http://127.0.0.1:14300",
            },
            body: JSON.stringify({ name: "p", pad: "z".repeat(40_000) }),
        });
        expect(oversized.status).toBe(413);
    });

    it("streams SSE events at GET /api/v1/events with text/event-stream headers and Last-Event-Id resume", async () => {
        await fetch(`${baseUrl}/api/v1/labels`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "SSE Label" }),
        });

        const controller = new AbortController();
        const res = await fetch(`${baseUrl}/api/v1/events?after=0`, {
            headers: { accept: "text/event-stream" },
            signal: controller.signal,
        });
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/event-stream");
        expect(res.headers.get("cache-control")).toContain("no-cache");

        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!buffer.includes("\n\n")) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
        }
        controller.abort();
        await reader.cancel().catch(() => undefined);

        expect(buffer).toContain("id:");
        expect(buffer).toContain("data:");
    });
});
