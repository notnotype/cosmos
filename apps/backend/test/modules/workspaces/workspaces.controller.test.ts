import { describe, expect, it, vi } from "vitest";
import {
    BadRequestException,
    ConflictException,
    HttpException,
    NotFoundException,
} from "@nestjs/common";
import {
    WorkspaceConflictError,
    WorkspaceNotFoundError,
    WorkspaceRevisionConflictError,
} from "../../../src/shared/primitives/index.js";
import {
    WorkspaceSynthesisError,
    WorkspacesController,
    type WorkspacesHttpPort,
} from "../../../src/modules/workspaces/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

const now = "2026-12-01T00:00:00.000Z";

function makeDetail(id = "ws-1") {
    return {
        id,
        title: "Workspace 1",
        description: "",
        kind: "dossier" as const,
        revision: 1,
        bindingCount: 0,
        freshness: "never_generated" as const,
        latestRevision: null,
        refreshPolicy: null,
        activeGeneration: null,
        createdAt: now,
        updatedAt: now,
        bindings: [],
        currentRevision: null,
        revisions: [],
        interactionState: {
            workspaceId: id,
            schemaVersion: 1 as const,
            revision: 1,
            notes: "",
            checklist: [],
            updatedAt: now,
        },
    };
}

function makePort(overrides: Partial<WorkspacesHttpPort> = {}): WorkspacesHttpPort {
    const detail = makeDetail();
    return {
        listWorkspaces: vi.fn(async () => ({ items: [] })),
        createWorkspace: vi.fn(async () => detail),
        getWorkspace: vi.fn(async () => detail),
        updateWorkspace: vi.fn(async () => detail),
        deleteWorkspace: vi.fn(async () => ({ ok: true as const, workspaceId: "ws-1" })),
        replaceWorkspaceBindings: vi.fn(async () => detail),
        updateInteractionState: vi.fn(async () => detail.interactionState),
        enqueueGeneration: vi.fn(async () => ({
            runId: "run-1",
            workspaceId: "ws-1",
            status: "queued" as const,
            modelId: "model-1",
            publishedRevision: null,
            provider: null,
            model: null,
            errorCode: null,
            createdAt: now,
            updatedAt: now,
        })),
        getGeneration: vi.fn(async () => ({
            runId: "run-1",
            workspaceId: "ws-1",
            status: "running" as const,
            modelId: "model-1",
            publishedRevision: null,
            provider: null,
            model: null,
            errorCode: null,
            createdAt: now,
            updatedAt: now,
        })),
        cancelGeneration: vi.fn(async () => ({
            runId: "run-1",
            workspaceId: "ws-1",
            status: "cancelled" as const,
            modelId: "model-1",
            publishedRevision: null,
            provider: null,
            model: null,
            errorCode: null,
            createdAt: now,
            updatedAt: now,
        })),
        getRevision: vi.fn(async () => ({
            id: "rev-1",
            revision: 1,
            renderMode: "report" as const,
            headline: "Report",
            producer: "agent",
            producerVersion: "workspace-synthesis@1",
            provider: "synthetic",
            model: "m1",
            workflowRunId: "run-1",
            createdAt: now,
            sections: [],
            input: { bindings: [], stories: [], sources: [], omittedStoryCount: 0, omittedSourceCount: 0 },
        })),
        ...overrides,
    };
}

describe("WorkspacesController", () => {
    it("handles all 11 routes with SchemaPipe validation and clean delegation", async () => {
        const port = makePort();
        const controller = withPipes(new WorkspacesController(port));

        await expect(controller.listWorkspaces({ limit: "10", kind: "dossier" } as never)).resolves.toEqual({ items: [] });
        expect(port.listWorkspaces).toHaveBeenCalledWith({ limit: 10, kind: "dossier" });

        await expect(controller.createWorkspace({ title: "New", kind: "learning" })).resolves.toMatchObject({ id: "ws-1" });
        await expect(controller.getWorkspace("ws-1")).resolves.toMatchObject({ id: "ws-1" });
        await expect(controller.updateWorkspace("ws-1", { expectedRevision: 1, title: "Up" })).resolves.toMatchObject({ id: "ws-1" });
        await expect(controller.deleteWorkspace("ws-1")).resolves.toEqual({ ok: true, workspaceId: "ws-1" });
        await expect(controller.replaceWorkspaceBindings("ws-1", { expectedRevision: 1, bindings: [] })).resolves.toMatchObject({ id: "ws-1" });
        await expect(
            controller.updateInteractionState("ws-1", { expectedRevision: 1, notes: "note", checklist: [] }),
        ).resolves.toMatchObject({ revision: 1 });

        await expect(controller.enqueueGeneration("ws-1", {}, "idem-1")).resolves.toMatchObject({ runId: "run-1" });
        expect(port.enqueueGeneration).toHaveBeenCalledWith("ws-1", {}, "idem-1");

        await expect(controller.getGeneration("ws-1", "run-1")).resolves.toMatchObject({ status: "running" });
        await expect(controller.cancelGeneration("ws-1", "run-1")).resolves.toMatchObject({ status: "cancelled" });
        await expect(controller.getRevision("ws-1", "1")).resolves.toMatchObject({ revision: 1 });
    });

    it("patches only refreshPolicy through updateWorkspace with schema normalization", async () => {
        const updatedDetail = {
            ...makeDetail(),
            revision: 2,
            refreshPolicy: { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true },
        };
        const port = makePort({ updateWorkspace: vi.fn(async () => updatedDetail) });
        const controller = withPipes(new WorkspacesController(port));

        await expect(
            controller.updateWorkspace("ws-1", {
                expectedRevision: 1,
                refreshPolicy: { enabled: true, intervalMs: 3_600_000 },
            } as never),
        ).resolves.toMatchObject({
            revision: 2,
            refreshPolicy: { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true },
        });
        expect(port.updateWorkspace).toHaveBeenCalledWith("ws-1", {
            expectedRevision: 1,
            refreshPolicy: { enabled: true, intervalMs: 3_600_000, onlyWhenStale: true },
        });
    });

    it("rejects invalid payloads, missing Idempotency-Key, and invalid revision with 400", async () => {
        const controller = withPipes(new WorkspacesController(makePort()));

        await expect(controller.createWorkspace({ title: "", kind: "dossier" })).rejects.toBeInstanceOf(BadRequestException);
        await expect(controller.enqueueGeneration("ws-1", {}, undefined)).rejects.toBeInstanceOf(BadRequestException);
        await expect(controller.getRevision("ws-1", "0")).rejects.toBeInstanceOf(BadRequestException);
        await expect(controller.getRevision("ws-1", "abc")).rejects.toBeInstanceOf(BadRequestException);
    });

    it("maps 404, 409, 400 invalid_configuration, and 503 dependency_unavailable accurately", async () => {
        const notFoundController = withPipes(
            new WorkspacesController(makePort({ getWorkspace: vi.fn().mockRejectedValue(new WorkspaceNotFoundError("ws-1")) })),
        );
        await expect(notFoundController.getWorkspace("ws-1")).rejects.toBeInstanceOf(NotFoundException);

        const revisionConflictController = withPipes(
            new WorkspacesController(
                makePort({ updateWorkspace: vi.fn().mockRejectedValue(new WorkspaceRevisionConflictError("ws-1")) }),
            ),
        );
        await expect(
            revisionConflictController.updateWorkspace("ws-1", { expectedRevision: 1, title: "x" }),
        ).rejects.toBeInstanceOf(ConflictException);

        const conflictController = withPipes(
            new WorkspacesController(
                makePort({ deleteWorkspace: vi.fn().mockRejectedValue(new WorkspaceConflictError("busy")) }),
            ),
        );
        await expect(conflictController.deleteWorkspace("ws-1")).rejects.toBeInstanceOf(ConflictException);

        const invalidConfigController = withPipes(
            new WorkspacesController(
                makePort({
                    enqueueGeneration: vi.fn().mockRejectedValue(
                        new WorkspaceSynthesisError("invalid_configuration", "no model"),
                    ),
                }),
            ),
        );
        await expect(invalidConfigController.enqueueGeneration("ws-1", {}, "idem-1")).rejects.toBeInstanceOf(
            BadRequestException,
        );

        const unavailableController = withPipes(
            new WorkspacesController(
                makePort({
                    getGeneration: vi.fn().mockRejectedValue(
                        new WorkspaceSynthesisError("dependency_unavailable", "busy", true),
                    ),
                }),
            ),
        );
        try {
            await unavailableController.getGeneration("ws-1", "run-1");
            expect.unreachable("should throw");
        } catch (error) {
            expect(error).toBeInstanceOf(HttpException);
            expect((error as HttpException).getStatus()).toBe(503);
        }
    });
});
