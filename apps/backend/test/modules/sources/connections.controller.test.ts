import { BadRequestException, ConflictException, HttpException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { createBuiltinManifestCatalog } from "@cosmos/backend";
import { connectorStateExportSchema, type ConnectorStateExport } from "@cosmos/api-views";
import {
    CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES,
    ConnectionsController,
} from "../../../src/modules/sources/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const connection = {
    id: "c1",
    name: "主账号",
    connectorId: "bilibili",
    account: null,
    scopeJson: null,
    configJson: null,
    status: "active",
    secretRef: "secret:c1",
    lastError: null,
    lastCheckedAt: null,
    createdAt: "2026-09-10T08:00:00.000Z",
    updatedAt: "2026-09-10T08:00:00.000Z",
};

const exported: ConnectorStateExport = {
    schemaVersion: 1,
    exportedAt: "2026-09-23T12:30:00.000Z",
    scope: { kind: "attributed", value: null },
    counts: { namespaces: 1, keys: 1 },
    namespaces: [{
        namespace: "plan:source-1",
        owner: { planId: "plan:source-1", sourceId: "source-1", connectionId: null },
        entries: [{
            key: "http-cache",
            value: { etag: 'W/"1"' },
            version: 2,
            updatedAt: "2026-09-23T12:00:00.000Z",
        }],
    }],
};

function makeController(repo: Record<string, unknown>, withCatalog = false) {
    return withPipes(new ConnectionsController(
        repo as never,
        withCatalog ? createBuiltinManifestCatalog() : undefined,
        undefined,
    ));
}

async function readBody(stream: NodeJS.ReadableStream): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
    return Buffer.concat(chunks).toString("utf8");
}

describe("ConnectionsController connections (ADR-0017)", () => {
    it("creates, lists and reads connections", async () => {
        const controller = makeController({
            createConnection: vi.fn(async () => connection),
            listConnections: vi.fn(async () => [connection]),
            getConnection: vi.fn(async (id: string) => (id === "c1" ? connection : null)),
            updateConnection: vi.fn(async () => connection),
            deleteConnection: vi.fn(async () => true),
        });
        await expect(controller.createConnection({ name: "主账号", connectorId: "bilibili" } as never))
            .resolves.toMatchObject({ id: "c1", status: "active" });
        await expect(controller.listConnections()).resolves.toHaveLength(1);
        await expect(controller.connection("c1")).resolves.toMatchObject({ id: "c1" });
        await expect(controller.deleteConnection("c1")).resolves.toMatchObject({ action: "connection.deleted" });
    });

    it("maps missing connection to 404 and rejects empty connection name", async () => {
        await expect(makeController({ getConnection: vi.fn(async () => null) }).connection("missing"))
            .rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ createConnection: vi.fn() }).createConnection({ name: "", connectorId: "bilibili" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it("enqueues login probes based on manifest auth.probeSupported and hides other job kinds", async () => {
        const probeJob = {
            id: "job-probe-1", kind: "connection-probe", sourceId: null, runId: null, status: "queued",
            attempts: 0, maxAttempts: 3, errorCode: null, error: null,
            createdAt: "2026-09-23T09:00:00.000Z", updatedAt: "2026-09-23T09:00:00.000Z", result: null,
        };
        const createConnectionProbeJob = vi.fn(async () => probeJob);
        const controller = makeController({
            getConnection: vi.fn(async (id: string) => (id === "c1" ? connection : null)),
            createConnectionProbeJob,
            getJob: vi.fn(async () => probeJob),
        }, true);

        await expect(controller.createConnectionProbe("c1", "probe-key-1"))
            .resolves.toMatchObject({ kind: "connection-probe", status: "queued" });
        await controller.createConnectionProbe("c1");
        expect(String((createConnectionProbeJob.mock.calls[1] as unknown as [{ idempotencyKey?: string }])[0].idempotencyKey)).toContain("connection-probe:");
        await expect(controller.connectionProbe("job-probe-1")).resolves.toMatchObject({ kind: "connection-probe" });

        await expect(makeController({ getConnection: vi.fn(async () => null) }, true).createConnectionProbe("missing"))
            .rejects.toBeInstanceOf(NotFoundException);
        const unsupportedJob = vi.fn();
        await expect(makeController({ getConnection: vi.fn(async () => ({ ...connection, connectorId: "rss" })), createConnectionProbeJob: unsupportedJob }, true)
            .createConnectionProbe("c1")).rejects.toBeInstanceOf(ConflictException);
        expect(unsupportedJob).not.toHaveBeenCalled();

        await expect(makeController({ getJob: vi.fn(async () => ({ id: "job-1", kind: "source-probe" })) }, true)
            .connectionProbe("job-1")).rejects.toBeInstanceOf(NotFoundException);
    });
});

describe("ConnectionsController connector state export/import (ING-012 / ADR-0026)", () => {
    it("exports by scope, defaults to attributed, rejects multi-scope and lists namespaces", async () => {
        const repo = { exportConnectorState: vi.fn().mockResolvedValue(exported) };
        const controller = makeController(repo);
        const file = await controller.exportConnectorState({ connectionId: "connection-1" } as never);
        expect(repo.exportConnectorState).toHaveBeenCalledWith({ kind: "connection", connectionId: "connection-1" });
        expect(file.getHeaders().type).toBe("application/json");
        expect(file.getHeaders().disposition).toBe('attachment; filename="cosmos-connector-state-2026-09-23T12-30-00.000Z.json"');
        const body = await readBody(file.getStream());
        expect(body.endsWith("\n")).toBe(true);
        expect(connectorStateExportSchema.parse(JSON.parse(body))).toEqual(exported);

        await controller.exportConnectorState({} as never);
        expect(repo.exportConnectorState).toHaveBeenCalledWith({ kind: "attributed" });

        const multiScopeErr = await controller.exportConnectorState({ planId: "plan:source-1", sourceId: "source-1" } as never).catch((v) => v);
        expect(multiScopeErr).toBeInstanceOf(BadRequestException);
        expect(multiScopeErr.getResponse()).toMatchObject({ code: "validation_failed" });

        const listed = [{ namespace: "plan:source-1", keyCount: 1, planId: "plan:source-1", sourceId: "source-1", connectionId: null, unattributed: false }];
        await expect(makeController({ listConnectorStateNamespaces: vi.fn().mockResolvedValue(listed) }).listConnectorStateNamespaces())
            .resolves.toEqual(listed);
    });

    it("validates imports and rejects oversized bodies before parsing", async () => {
        const result = { mode: "overwrite" as const, namespaces: 1, created: 0, overwritten: 1, skipped: 0 };
        const repo = { importConnectorState: vi.fn().mockResolvedValue(result) };
        const controller = makeController(repo);

        await expect(controller.importConnectorState(undefined, { mode: "overwrite", targetNamespace: "plan:source-2", export: exported }))
            .resolves.toEqual(result);

        const badRepo = { importConnectorState: vi.fn() };
        const badErr = await makeController(badRepo).importConnectorState(undefined, { mode: "skip-existing", export: { schemaVersion: 2 } }).catch((v) => v);
        expect(badErr).toBeInstanceOf(BadRequestException);
        expect(badRepo.importConnectorState).not.toHaveBeenCalled();

        const sizeRepo = { importConnectorState: vi.fn() };
        const sizeController = makeController(sizeRepo);
        const declared = await sizeController.importConnectorState(String(CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES + 1), { export: exported }).catch((v) => v);
        expect((declared as HttpException).getStatus()).toBe(413);
        expect((declared as HttpException).getResponse()).toMatchObject({ code: "payload_too_large" });

        const measured = await sizeController.importConnectorState(undefined, { padding: "x".repeat(CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES) }).catch((v) => v);
        expect((measured as HttpException).getStatus()).toBe(413);
        expect(sizeRepo.importConnectorState).not.toHaveBeenCalled();
    });
});
