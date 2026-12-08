import type { Logger } from "@cosmos/logging";
import {
    WorkspaceSynthesisError,
    type WorkspaceScheduledRefreshTarget,
} from "../modules/workspaces/index.js";

export interface WorkspaceScheduleQueueOptions {
    listScheduledRefreshTargets: () => Promise<readonly WorkspaceScheduledRefreshTarget[]>;
    hasActiveDefaultModel: () => Promise<boolean>;
    enqueue: (input: {
        workspaceId: string;
        idempotencyKey: string;
    }) => Promise<{ runId: string; status: string }>;
    logger: Logger;
}

export function createWorkspaceScheduleQueue(
    options: WorkspaceScheduleQueueOptions,
): (now?: Date) => Promise<void> {
    const lastSkipBucket = new Map<string, number>();

    const logSkipOnce = (
        level: "debug" | "warn",
        workspaceId: string,
        reason: string,
        bucket: number,
    ): void => {
        const key = `${workspaceId}:${reason}`;
        if (lastSkipBucket.get(key) === bucket) {
            return;
        }
        lastSkipBucket.set(key, bucket);
        options.logger[level]("workspace.refresh.skipped", {
            workspaceId,
            reason,
            bucket,
        });
    };

    const clearSkipBuckets = (workspaceId: string): void => {
        const prefix = `${workspaceId}:`;
        for (const key of lastSkipBucket.keys()) {
            if (key.startsWith(prefix)) {
                lastSkipBucket.delete(key);
            }
        }
    };

    return async (now = new Date()): Promise<void> => {
        const targets = await options.listScheduledRefreshTargets();
        if (targets.length === 0) {
            return;
        }

        let defaultModelActive: boolean | null = null;

        for (const target of targets) {
            const bucket = Math.floor(now.getTime() / target.intervalMs);
            try {
                if (target.bindingCount === 0) {
                    logSkipOnce("debug", target.workspaceId, "no_bindings", bucket);
                    continue;
                }
                if (target.hasActiveRun) {
                    logSkipOnce("debug", target.workspaceId, "active_run", bucket);
                    continue;
                }
                if (target.onlyWhenStale && target.freshness === "up_to_date") {
                    logSkipOnce("debug", target.workspaceId, "up_to_date", bucket);
                    continue;
                }

                const lastRunAt = target.lastRunAt
                    ? Date.parse(target.lastRunAt)
                    : Number.NEGATIVE_INFINITY;
                if (Number.isFinite(lastRunAt) && now.getTime() - lastRunAt < target.intervalMs) {
                    continue;
                }

                if (defaultModelActive === null) {
                    defaultModelActive = await options.hasActiveDefaultModel();
                }
                if (!defaultModelActive) {
                    logSkipOnce("warn", target.workspaceId, "no_active_default_model", bucket);
                    continue;
                }

                const queued = await options.enqueue({
                    workspaceId: target.workspaceId,
                    idempotencyKey: `workspace-schedule:${target.workspaceId}:${bucket}`,
                });
                clearSkipBuckets(target.workspaceId);
                options.logger.child({ runId: queued.runId }).info("workspace.refresh.queued", {
                    workspaceId: target.workspaceId,
                    triggerKind: "schedule",
                    status: queued.status,
                    freshness: target.freshness,
                    onlyWhenStale: target.onlyWhenStale,
                });
            } catch (error) {
                if (
                    error instanceof WorkspaceSynthesisError
                    && (error.code === "conflict" || error.code === "invalid_configuration")
                ) {
                    logSkipOnce("warn", target.workspaceId, error.code, bucket);
                    continue;
                }
                options.logger.error(
                    "workspace.refresh.queue_failed",
                    {
                        workspaceId: target.workspaceId,
                        triggerKind: "schedule",
                    },
                    error,
                );
            }
        }
    };
}
