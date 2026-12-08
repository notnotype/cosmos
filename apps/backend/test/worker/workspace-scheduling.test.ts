import { describe, expect, it, vi } from "vitest";

import type { Logger } from "@cosmos/logging";
import {
    WorkspaceSynthesisError,
    type WorkspaceScheduledRefreshTarget,
} from "../../src/modules/workspaces/index.js";
import { createWorkspaceScheduleQueue } from "../../src/worker/workspace-scheduling.js";

interface LoggedEntry {
    level: "debug" | "info" | "warn" | "error";
    event: string;
    fields: Record<string, unknown>;
    context: Record<string, unknown>;
    error?: unknown;
}

function makeTarget(
    overrides: Partial<WorkspaceScheduledRefreshTarget> & { workspaceId: string },
): WorkspaceScheduledRefreshTarget {
    return {
        intervalMs: 60_000,
        onlyWhenStale: true,
        freshness: "stale",
        hasActiveRun: false,
        bindingCount: 1,
        lastRunAt: null,
        ...overrides,
    };
}

function makeLogger(): Logger & { entries: LoggedEntry[] } {
    const entries: LoggedEntry[] = [];
    const createChild = (context: Record<string, unknown>): Logger => ({
        child: (extra) => createChild({ ...context, ...extra }),
        withContext: (_ctx, callback) => callback(),
        debug: (event, fields = {}) => {
            entries.push({ level: "debug", event, fields, context });
        },
        info: (event, fields = {}) => {
            entries.push({ level: "info", event, fields, context });
        },
        warn: (event, fields = {}) => {
            entries.push({ level: "warn", event, fields, context });
        },
        error: (event, fields = {}, error) => {
            entries.push({ level: "error", event, fields, context, error });
        },
        close: async () => undefined,
    });
    return Object.assign(createChild({}), { entries });
}

const NOW = new Date("2026-09-03T12:00:00.000Z");

describe("createWorkspaceScheduleQueue", () => {
    it("queues due workspace on first run with bucketed idempotency key and info log", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-ws-1", status: "queued" }));
        const hasActiveDefaultModel = vi.fn(async () => true);
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-1", intervalMs: 60_000, freshness: "never_generated" }),
            ],
            hasActiveDefaultModel,
            enqueue,
            logger,
        });

        await tick(NOW);

        const bucket = Math.floor(NOW.getTime() / 60_000);
        expect(hasActiveDefaultModel).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith({
            workspaceId: "ws-1",
            idempotencyKey: `workspace-schedule:ws-1:${bucket}`,
        });
        expect(logger.entries).toEqual([
            {
                level: "info",
                event: "workspace.refresh.queued",
                context: { runId: "run-ws-1" },
                fields: {
                    workspaceId: "ws-1",
                    triggerKind: "schedule",
                    status: "queued",
                    freshness: "never_generated",
                    onlyWhenStale: true,
                },
            },
        ]);
    });

    it("skips workspaces whose refresh interval has not elapsed", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-1", status: "queued" }));
        const hasActiveDefaultModel = vi.fn(async () => true);
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({
                    workspaceId: "ws-recent",
                    intervalMs: 60_000,
                    lastRunAt: new Date(NOW.getTime() - 30_000).toISOString(),
                }),
            ],
            hasActiveDefaultModel,
            enqueue,
            logger,
        });

        await tick(NOW);

        expect(enqueue).not.toHaveBeenCalled();
        expect(hasActiveDefaultModel).not.toHaveBeenCalled();
        expect(logger.entries).toEqual([]);
    });

    it("queues again once the interval has elapsed after the last run", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-ws-2", status: "queued" }));
        const lastRunAt = new Date(NOW.getTime() - 30_000).toISOString();
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-1", intervalMs: 60_000, lastRunAt }),
            ],
            hasActiveDefaultModel: async () => true,
            enqueue,
            logger,
        });

        await tick(NOW);
        expect(enqueue).not.toHaveBeenCalled();

        const later = new Date(NOW.getTime() + 30_000);
        await tick(later);
        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith({
            workspaceId: "ws-1",
            idempotencyKey: `workspace-schedule:ws-1:${Math.floor(later.getTime() / 60_000)}`,
        });
    });

    it("respects onlyWhenStale: true by skipping up_to_date and queuing stale or never_generated", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async ({ workspaceId }) => ({ runId: `run-${workspaceId}`, status: "queued" }));
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-up", onlyWhenStale: true, freshness: "up_to_date" }),
                makeTarget({ workspaceId: "ws-stale", onlyWhenStale: true, freshness: "stale" }),
                makeTarget({ workspaceId: "ws-new", onlyWhenStale: true, freshness: "never_generated" }),
            ],
            hasActiveDefaultModel: async () => true,
            enqueue,
            logger,
        });

        await tick(NOW);

        expect(enqueue.mock.calls.map(([input]) => input.workspaceId)).toEqual(["ws-stale", "ws-new"]);
        expect(logger.entries.find((entry) => entry.event === "workspace.refresh.skipped")).toMatchObject({
            level: "debug",
            fields: { workspaceId: "ws-up", reason: "up_to_date" },
        });
    });

    it("queues when onlyWhenStale is false even if freshness is up_to_date", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-force", status: "queued" }));
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-force", onlyWhenStale: false, freshness: "up_to_date" }),
            ],
            hasActiveDefaultModel: async () => true,
            enqueue,
            logger,
        });

        await tick(NOW);

        expect(enqueue).toHaveBeenCalledTimes(1);
        expect(enqueue).toHaveBeenCalledWith({
            workspaceId: "ws-force",
            idempotencyKey: `workspace-schedule:ws-force:${Math.floor(NOW.getTime() / 60_000)}`,
        });
    });

    it("skips targets that already have an active run", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-1", status: "queued" }));
        const hasActiveDefaultModel = vi.fn(async () => true);
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-active", hasActiveRun: true }),
            ],
            hasActiveDefaultModel,
            enqueue,
            logger,
        });

        await tick(NOW);

        expect(enqueue).not.toHaveBeenCalled();
        expect(hasActiveDefaultModel).not.toHaveBeenCalled();
        expect(logger.entries[0]).toMatchObject({
            level: "debug",
            event: "workspace.refresh.skipped",
            fields: { workspaceId: "ws-active", reason: "active_run" },
        });
    });

    it("skips targets with zero bindings", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-1", status: "queued" }));
        const hasActiveDefaultModel = vi.fn(async () => true);
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-empty", bindingCount: 0 }),
            ],
            hasActiveDefaultModel,
            enqueue,
            logger,
        });

        await tick(NOW);

        expect(enqueue).not.toHaveBeenCalled();
        expect(hasActiveDefaultModel).not.toHaveBeenCalled();
        expect(logger.entries[0]).toMatchObject({
            level: "debug",
            event: "workspace.refresh.skipped",
            fields: { workspaceId: "ws-empty", reason: "no_bindings" },
        });
    });

    it("warns once per bucket when no active default model and skips lazy check when all targets skip early", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async () => ({ runId: "run-1", status: "queued" }));
        const hasActiveDefaultModel = vi.fn(async () => false);
        let targets: WorkspaceScheduledRefreshTarget[] = [
            makeTarget({ workspaceId: "ws-skip", bindingCount: 0 }),
        ];
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => targets,
            hasActiveDefaultModel,
            enqueue,
            logger,
        });

        await tick(NOW);
        expect(hasActiveDefaultModel).not.toHaveBeenCalled();

        targets = [
            makeTarget({ workspaceId: "ws-due-1", intervalMs: 60_000 }),
            makeTarget({ workspaceId: "ws-due-2", intervalMs: 60_000 }),
        ];
        await tick(NOW);
        await tick(new Date(NOW.getTime() + 10_000));

        // Checked once per tick (per-tick lazy cache), not per target.
        expect(hasActiveDefaultModel).toHaveBeenCalledTimes(2);
        expect(enqueue).not.toHaveBeenCalled();
        const modelWarnings = logger.entries.filter(
            (entry) => entry.level === "warn" && entry.fields.reason === "no_active_default_model",
        );
        expect(modelWarnings).toHaveLength(2);
        expect(modelWarnings.map((entry) => entry.fields.workspaceId)).toEqual(["ws-due-1", "ws-due-2"]);

        // Next bucket emits warning again.
        await tick(new Date(NOW.getTime() + 60_000));
        const modelWarningsAfter = logger.entries.filter(
            (entry) => entry.level === "warn" && entry.fields.reason === "no_active_default_model",
        );
        expect(modelWarningsAfter).toHaveLength(4);
    });

    it("downgrades conflict/invalid_configuration errors to deduplicated warn skips and isolates unexpected errors", async () => {
        const logger = makeLogger();
        const enqueue = vi.fn(async ({ workspaceId }: { workspaceId: string }) => {
            if (workspaceId === "ws-conflict") {
                throw new WorkspaceSynthesisError("conflict", "active run");
            }
            if (workspaceId === "ws-invalid") {
                throw new WorkspaceSynthesisError("invalid_configuration", "no model");
            }
            if (workspaceId === "ws-boom") {
                throw new Error("unexpected db failure");
            }
            return { runId: `run-${workspaceId}`, status: "queued" };
        });
        const tick = createWorkspaceScheduleQueue({
            listScheduledRefreshTargets: async () => [
                makeTarget({ workspaceId: "ws-conflict", intervalMs: 60_000 }),
                makeTarget({ workspaceId: "ws-invalid", intervalMs: 60_000 }),
                makeTarget({ workspaceId: "ws-boom", intervalMs: 60_000 }),
                makeTarget({ workspaceId: "ws-ok", intervalMs: 60_000 }),
            ],
            hasActiveDefaultModel: async () => true,
            enqueue,
            logger,
        });

        await tick(NOW);
        await tick(new Date(NOW.getTime() + 5_000));

        expect(
            logger.entries.filter(
                (entry) => entry.level === "warn" && entry.fields.workspaceId === "ws-conflict",
            ),
        ).toHaveLength(1);
        expect(
            logger.entries.filter(
                (entry) => entry.level === "warn" && entry.fields.workspaceId === "ws-invalid",
            ),
        ).toHaveLength(1);
        expect(
            logger.entries.filter(
                (entry) => entry.level === "error" && entry.event === "workspace.refresh.queue_failed",
            ),
        ).toHaveLength(2);
        expect(
            logger.entries.filter(
                (entry) => entry.level === "info" && entry.event === "workspace.refresh.queued",
            ),
        ).toHaveLength(2);
    });
});
