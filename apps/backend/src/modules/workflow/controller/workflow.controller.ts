import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Get,
    Header,
    Headers,
    Inject,
    InternalServerErrorException,
    NotFoundException,
    Optional,
    Param,
    Post,
    Query,
    Sse,
    type MessageEvent,
} from "@nestjs/common";
import { Observable } from "rxjs";
import { ZodError } from "zod";
import { runControlResultSchema, type RunControlAction } from "@cosmos/api-views";
import {
    catalogPage,
    clampLimit,
    requireIdempotencyKey,
    throwValidationError,
} from "../../../shared/http/index.js";
import {
    WorkflowHostError,
    type WorkflowEnvelope,
    type WorkflowHostStore,
} from "../application/workflow-host.js";
import type { IngestWorkflowControlService } from "../application/workflow-control.js";
import { toPublicWorkflowRun } from "../application/public-run-projection.js";
import type { WorkflowRunsHttpPort } from "../ports/workflow-http.port.js";
import {
    cancelRunPipe,
    recoverRunPipe,
    rerunRunPipe,
    type CancelRunCommand,
    type RecoverRunCommand,
    type RerunRunCommand,
} from "../dto/workflow.dto.js";

export const WORKFLOW_RUNS_HTTP_PORT = "COSMOS_WORKFLOW_RUNS_HTTP_PORT";

function parseEventCursor(value: string | undefined): number {
    const parsed = Number.parseInt(value ?? "0", 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function runControlError(error: unknown): never {
    if (error instanceof ZodError) throwValidationError(error);
    if (error instanceof WorkflowHostError) {
        switch (error.code) {
            case "not_found":
                throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
            case "conflict":
                throw new ConflictException({ code: "conflict", message: error.message, retryable: false });
            case "invalid_state":
                throw new BadRequestException({ code: "invalid_state", message: error.message, retryable: false });
            default:
                throw new InternalServerErrorException({
                    code: "internal_error",
                    message: error.message,
                    retryable: false,
                });
        }
    }
    throw error;
}

function toRunControlResult(
    action: RunControlAction,
    envelope: WorkflowEnvelope,
    explanation: { reuse: string; sideEffects: string },
) {
    return runControlResultSchema.parse({
        action,
        run: toPublicWorkflowRun(envelope),
        reuse: explanation.reuse,
        sideEffects: explanation.sideEffects,
    });
}

@Controller()
export class WorkflowController {
    constructor(
        @Inject(WORKFLOW_RUNS_HTTP_PORT)
        private readonly runs: WorkflowRunsHttpPort,
        @Optional()
        @Inject("COSMOS_WORKFLOW_STORE")
        private readonly workflowStore?: WorkflowHostStore,
        @Optional()
        @Inject("COSMOS_WORKFLOW_CONTROL")
        private readonly workflowControl?: IngestWorkflowControlService,
    ) {}

    private requireWorkflowStore(): WorkflowHostStore {
        if (!this.workflowStore) {
            throw new ConflictException({
                code: "conflict",
                message: "The durable workflow host is not enabled.",
                retryable: false,
            });
        }
        return this.workflowStore;
    }

    @Get("runs")
    async listRuns(@Query("sourceId") sourceId?: string, @Query("limit") limit?: string) {
        const envelopes = await this.requireWorkflowStore().listWorkflowRuns({
            sourceId: sourceId ?? null,
            limit: clampLimit(limit),
        });
        return envelopes.map(toPublicWorkflowRun);
    }

    @Get("runs/:runId")
    async run(@Param("runId") runId: string) {
        const envelope = await this.workflowStore?.loadWorkflowEnvelope(runId);
        if (envelope) return toPublicWorkflowRun(envelope);
        const result = await this.runs.getRun(runId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Run not found: ${runId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("workflow-runs/:runId")
    async workflowRun(@Param("runId") runId: string) {
        return this.run(runId);
    }

    @Post("runs/:runId/cancellations")
    async cancelRun(
        @Param("runId") runId: string,
        @Body(cancelRunPipe) body: CancelRunCommand = {},
    ) {
        try {
            const envelope = await this.requireWorkflowStore().cancelWorkflowRun({
                runId,
                reason: body.reason ?? null,
            });
            return toRunControlResult("cancelled", envelope, {
                reuse: "已入库的 Observation/Entry/Revision 保留不回滚；幂等去重保证重跑不会重复。",
                sideEffects: "取消是终态：后续 Worker 写入被拒绝，不再产生新副作用。",
            });
        } catch (error) {
            runControlError(error);
        }
    }

    @Post("runs/:runId/recoveries")
    async recoverRun(
        @Param("runId") runId: string,
        @Body(recoverRunPipe) _body: RecoverRunCommand = {},
    ) {
        try {
            const envelope = await this.requireWorkflowStore().recoverWorkflowRun({ runId });
            return toRunControlResult("recovered", envelope, {
                reuse: "复用已持久化的进度：从最后一个安全步骤续跑，不从头重来。",
                sideEffects: "恢复后 Worker 重新认领并继续执行后续步骤（Kernel rerun）。",
            });
        } catch (error) {
            runControlError(error);
        }
    }

    @Post("runs/:runId/re-runs")
    async rerunRun(
        @Param("runId") runId: string,
        @Body(rerunRunPipe) _body: RerunRunCommand = {},
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            if (!this.workflowControl) {
                throw new ConflictException({
                    code: "conflict",
                    message: "The durable workflow host is not enabled.",
                    retryable: false,
                });
            }
            const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
            const key = providedKey ?? `rerun:${runId}:${randomUUID()}`;
            const envelope = await this.workflowControl.rerun({ runId, idempotencyKey: key });
            return toRunControlResult("rerun", envelope, {
                reuse: "复用已入库内容（按 external key 幂等去重），不重复写 Observation/Entry。",
                sideEffects: "从来源当前 checkpoint 重新 fetch + ingest，产生一个全新的 Run。",
            });
        } catch (error) {
            runControlError(error);
        }
    }

    @Get("runs/:runId/jobs")
    async runJobs(@Param("runId") runId: string) {
        return { items: await this.runs.listRunJobs(runId) };
    }

    @Get("jobs/:jobId")
    async job(@Param("jobId") jobId: string) {
        const result = await this.runs.getJob(jobId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Job not found: ${jobId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("jobs/:jobId/attempts")
    async attempts(@Param("jobId") jobId: string) {
        return catalogPage(await this.runs.listWorkflowAttempts(jobId));
    }

    @Get("attempts/:attemptId")
    async attempt(@Param("attemptId") attemptId: string) {
        const result = await this.runs.getWorkflowAttempt(attemptId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Attempt not found: ${attemptId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Sse("events")
    @Header("Cache-Control", "no-cache")
    @Header("Connection", "keep-alive")
    events(
        @Headers("last-event-id") lastEventId?: string,
        @Query("after") after?: string,
    ): Observable<MessageEvent> {
        let cursor = parseEventCursor(lastEventId ?? after);
        const replayLimit = Math.min(
            Math.max(
                Number.parseInt(process.env.COSMOS_SSE_REPLAY_LIMIT ?? "100", 10),
                1,
            ),
            1_000,
        );

        return new Observable<MessageEvent>((subscriber) => {
            let closed = false;
            let running = false;
            let lastKeepAliveAt = 0;

            const poll = async (): Promise<void> => {
                if (closed || running) return;
                running = true;
                try {
                    const events = await this.runs.events({
                        afterSequence: cursor,
                        limit: replayLimit + 1,
                    });
                    if (events.length > replayLimit) {
                        const latestEventId = String(await this.runs.latestEventSequence());
                        cursor = Number.parseInt(latestEventId, 10);
                        subscriber.next({
                            id: latestEventId,
                            type: "message",
                            data: JSON.stringify({
                                id: latestEventId,
                                type: "snapshot_required",
                                version: "v1",
                                occurredAt: new Date().toISOString(),
                                payload: { reason: "replay_limit", latestEventId },
                            }),
                        });
                    } else {
                        for (const event of events) {
                            cursor = Number.parseInt(event.id, 10);
                            subscriber.next({
                                id: event.id,
                                type: "message",
                                data: JSON.stringify(event),
                            });
                        }
                        if (events.length === 0 && Date.now() - lastKeepAliveAt >= 10_000) {
                            lastKeepAliveAt = Date.now();
                            subscriber.next({
                                id: String(cursor),
                                type: "message",
                                data: JSON.stringify({
                                    id: String(cursor),
                                    type: "keepalive.v1",
                                    version: "v1",
                                    occurredAt: new Date().toISOString(),
                                    payload: {},
                                }),
                            });
                        }
                    }
                } catch (error) {
                    subscriber.error(error);
                } finally {
                    running = false;
                }
            };

            void poll();
            const timer = setInterval(() => {
                void poll();
            }, 500);

            return () => {
                closed = true;
                clearInterval(timer);
            };
        });
    }
}
