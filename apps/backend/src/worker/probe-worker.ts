/** 轻量连通性探测 Worker 循环（source-probe / source-config-probe / connection-probe）。 */

import { resolveLogger } from "@cosmos/plugin-sdk";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { CosmosRepository } from "../composition/repository-port.js";
import type {
    ConnectionProbeService,
    ConnectorProbeService,
    SourceConfigProbeService,
} from "../modules/sources/index.js";
import {
    normalizeFailure,
    readConfigProbeCommand,
    readConnectionProbeConnectionId,
    readOptionalSourceId,
    readSourceId,
    retryDelayMs,
} from "./failure-helpers.js";

export interface ClaimedProbeJob {
    id: string;
    kind: string;
    leaseToken: string;
    attempts: number;
    maxAttempts: number;
    payload: unknown;
}

export type CompleteProbeJobInput = Parameters<CosmosRepository["completeJob"]>[0];

export interface ProbeWorkerOptions {
    owner: string;
    leaseMs: number;
    probe?: ConnectorProbeService;
    configProbe?: SourceConfigProbeService;
    /** 连接登录探测（Proposal connection-login-lifecycle-v1 决定 2）；不接线时该 Job 走失败终态。 */
    connectionProbe?: ConnectionProbeService;
    logger?: LoggerPort;
}

export interface ProbeJobResult {
    jobId: string;
    status: "succeeded" | "retry_wait" | "failed_terminal";
    attempts: number;
}

export class ProbeWorker {
    private readonly logger: LoggerPort;

    constructor(
        private readonly repository: Pick<
            CosmosRepository,
            "claimNextJob" | "renewJobLease" | "completeJob"
        >,
        private readonly options: ProbeWorkerOptions,
    ) {
        this.logger = resolveLogger(options.logger);
    }

    async pollOnce(): Promise<ProbeJobResult | null> {
        const job = await this.repository.claimNextJob({
            owner: this.options.owner,
            leaseMs: this.options.leaseMs,
            acceptedKinds: [
                "source-probe",
                "source-config-probe",
                ...(this.options.connectionProbe ? ["connection-probe" as const] : []),
            ],
        });
        if (!job) {
            return null;
        }
        const sourceId = readOptionalSourceId(job.payload);
        const logger = this.logger.child({
            jobId: job.id,
            ...(sourceId ? { sourceId } : {}),
        });
        logger.info("job.claimed", {
            kind: job.kind,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
        });

        const leaseHeartbeatMs = Math.max(
            1_000,
            Math.floor(this.options.leaseMs / 3),
        );
        const leaseHeartbeat = setInterval(() => {
            void (async () => {
                const renewed = await logger.withContext(
                    {
                        jobId: job.id,
                        ...(sourceId ? { sourceId } : {}),
                    },
                    () => this.repository.renewJobLease({
                        jobId: job.id,
                        leaseToken: job.leaseToken,
                        leaseMs: this.options.leaseMs,
                    }),
                );
                if (!renewed) {
                    logger.warn("job.lease_lost", {
                        kind: job.kind,
                    });
                    return;
                }
                logger.debug("job.lease_renewed", {
                    kind: job.kind,
                });
            })().catch((error) => {
                logger.error("job.lease_renew_failed", {
                    kind: job.kind,
                }, error);
            });
        }, leaseHeartbeatMs);

        try {
            if (job.kind === "source-probe" && this.options.probe) {
                const result = await logger.withContext(
                    {
                        jobId: job.id,
                        ...(sourceId ? { sourceId } : {}),
                    },
                    () => this.options.probe!.runSource(
                        readSourceId(job.payload),
                    ),
                );
                const completed = await this.completeClaimedJob(job, logger, {
                    status: "succeeded",
                    result,
                });
                if (completed) {
                    logger.info("job.completed", {
                        kind: job.kind,
                        status: "succeeded",
                        attempts: job.attempts,
                    });
                }
                return completed
                    ? {
                        jobId: job.id,
                        status: "succeeded",
                        attempts: job.attempts,
                    }
                    : null;
            }
            if (job.kind === "source-config-probe" && this.options.configProbe) {
                const command = readConfigProbeCommand(job.payload);
                const result = await logger.withContext(
                    { jobId: job.id },
                    () => this.options.configProbe!.run(command),
                );
                const completed = await this.completeClaimedJob(job, logger, {
                    status: "succeeded",
                    result,
                });
                if (completed) {
                    logger.info("job.completed", {
                        kind: job.kind,
                        status: "succeeded",
                        attempts: job.attempts,
                    });
                }
                return completed
                    ? {
                        jobId: job.id,
                        status: "succeeded",
                        attempts: job.attempts,
                    }
                    : null;
            }
            if (job.kind === "connection-probe" && this.options.connectionProbe) {
                const connectionId = readConnectionProbeConnectionId(job.payload);
                const result = await logger.withContext(
                    { jobId: job.id },
                    () => this.options.connectionProbe!.run(connectionId),
                );
                const completed = await this.completeClaimedJob(job, logger, {
                    status: "succeeded",
                    result,
                });
                if (completed) {
                    logger.info("job.completed", {
                        kind: job.kind,
                        status: "succeeded",
                        attempts: job.attempts,
                    });
                }
                return completed
                    ? {
                        jobId: job.id,
                        status: "succeeded",
                        attempts: job.attempts,
                    }
                    : null;
            }
            const completed = await this.completeClaimedJob(job, logger, {
                status: "failed_terminal",
                error: `Unsupported job: ${job.kind}`,
            });
            if (!completed) {
                return null;
            }
            logger.error("job.failed_terminal", {
                kind: job.kind,
                status: "failed_terminal",
                attempts: job.attempts,
                errorCode: "unsupported_job",
            });
            return {
                jobId: job.id,
                status: "failed_terminal",
                attempts: job.attempts,
            };
        } catch (error) {
            return this.finishFailedJob(job, error);
        } finally {
            clearInterval(leaseHeartbeat);
        }
    }

    private async completeClaimedJob(
        job: ClaimedProbeJob,
        logger: LoggerPort,
        input: Omit<CompleteProbeJobInput, "jobId" | "leaseToken">,
    ): Promise<boolean> {
        const sourceId = readOptionalSourceId(job.payload);
        try {
            const completed = await logger.withContext(
                {
                    jobId: job.id,
                    ...(sourceId ? { sourceId } : {}),
                },
                () => this.repository.completeJob({
                    jobId: job.id,
                    leaseToken: job.leaseToken,
                    ...input,
                }),
            );
            if (!completed) {
                logger.warn("job.completion_rejected", {
                    kind: job.kind,
                    status: input.status,
                    attempts: job.attempts,
                });
            }
            return completed;
        } catch (error) {
            logger.error("job.completion_failed", {
                kind: job.kind,
                status: input.status,
                attempts: job.attempts,
            }, error);
            return false;
        }
    }

    private async finishFailedJob(
        job: ClaimedProbeJob,
        error: unknown,
    ): Promise<ProbeJobResult | null> {
        const failure = normalizeFailure(error);
        const message = failure.message;
        const errorCode = failure.code;
        const terminal = job.attempts >= job.maxAttempts
            || !failure.retryable;
        const sourceId = readOptionalSourceId(job.payload);
        const logger = this.logger.child({
            jobId: job.id,
            ...(sourceId ? { sourceId } : {}),
        });
        const retryDelay = terminal
            ? undefined
            : retryDelayMs(job.attempts);
        const completed = await this.completeClaimedJob(job, logger, {
            status: terminal ? "failed_terminal" : "retry_wait",
            error: message,
            errorCode,
            retryDelayMs: retryDelay,
        });
        if (completed) {
            logger[terminal ? "error" : "warn"](
                terminal ? "job.failed_terminal" : "job.retry_scheduled",
                {
                    status: terminal ? "failed_terminal" : "retry_wait",
                    attempts: job.attempts,
                    maxAttempts: job.maxAttempts,
                    errorCode,
                    retryDelayMs: retryDelay,
                },
                error,
            );
        }
        return completed
            ? {
                jobId: job.id,
                status: terminal ? "failed_terminal" : "retry_wait",
                attempts: job.attempts,
            }
            : null;
    }
}
