import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Delete,
    Get,
    Headers,
    HttpCode,
    Inject,
    NotFoundException,
    Optional,
    Param,
    Patch,
    Post,
} from "@nestjs/common";
import type { CreateSourceCommand } from "@cosmos/api-views";
import type { Logger } from "@cosmos/logging";
import { mapDomainCommandError, requireIdempotencyKey } from "../../../shared/http/index.js";
import {
    toPublicWorkflowRun,
    WorkflowHostConflictError,
    type IngestWorkflowControlService,
} from "../../workflow/index.js";
import { toPublicSource } from "../application/public-source-projection.js";
import { SourceProbeService } from "../application/source-probe.service.js";
import type { SourcesHttpPort } from "../ports/sources-http.port.js";
import {
    createSourcePipe,
    deleteSourcePipe,
    sourceConfigProbePipe,
    updateCollectionPlanPipe,
    updateSourcePipe,
    type DeleteSourceCommand,
    type SourceConfigProbeCommand,
    type UpdateCollectionPlanCommand,
    type UpdateSourceCommand,
} from "../dto/sources.dto.js";

export const SOURCES_HTTP_PORT = "COSMOS_SOURCES_HTTP_PORT";

@Controller()
export class SourcesController {
    constructor(
        @Inject(SOURCES_HTTP_PORT)
        private readonly sourcesPort: SourcesHttpPort,
        @Inject(SourceProbeService)
        private readonly sourceProbe: SourceProbeService,
        @Optional()
        @Inject("COSMOS_WORKFLOW_CONTROL")
        private readonly workflowControl?: IngestWorkflowControlService,
        @Optional()
        @Inject("COSMOS_LOGGER")
        private readonly logger?: Logger,
    ) {}

    private validateSourceDefinition(
        input: Pick<CreateSourceCommand, "sourceDefinitionRef" | "operationId" | "config">,
    ): void {
        try {
            this.sourceProbe.validate(input);
        } catch (error) {
            throw new BadRequestException({
                code: "validation_failed",
                message: error instanceof Error ? error.message : "Source configuration is invalid.",
                retryable: false,
            });
        }
    }

    @Get("sources")
    async listSources() {
        return (await this.sourcesPort.listSources()).map(toPublicSource);
    }

    @Get("sources/:sourceId")
    async getSource(@Param("sourceId") sourceId: string) {
        const source = await this.sourcesPort.getSource(sourceId);
        if (!source) {
            throw new NotFoundException({
                code: "not_found",
                message: `Source not found: ${sourceId}`,
                retryable: false,
            });
        }
        return toPublicSource(source);
    }

    @Post("sources")
    async createSource(@Body(createSourcePipe) command: CreateSourceCommand) {
        try {
            this.validateSourceDefinition(command);
            if (command.connectionId) {
                const connection = await this.sourcesPort.getConnection(command.connectionId);
                if (!connection) {
                    throw new NotFoundException({
                        code: "not_found",
                        message: `Connection not found: ${command.connectionId}`,
                        retryable: false,
                    });
                }
            }
            return toPublicSource(await this.sourcesPort.createSource(command));
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Patch("sources/:sourceId")
    async updateSource(
        @Param("sourceId") sourceId: string,
        @Body(updateSourcePipe) input: UpdateSourceCommand,
    ) {
        try {
            const source = await this.sourcesPort.getSource(sourceId);
            if (!source) {
                throw new NotFoundException({
                    code: "not_found",
                    message: `Source not found: ${sourceId}`,
                    retryable: false,
                });
            }
            if (input.config !== undefined) {
                this.validateSourceDefinition({
                    sourceDefinitionRef: source.sourceDefinitionRef,
                    operationId: source.operationId,
                    config: input.config,
                });
            }
            return toPublicSource(await this.sourcesPort.updateSource(sourceId, input));
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Post("sources/:sourceId/removals")
    async deleteSource(
        @Param("sourceId") sourceId: string,
        @Body(deleteSourcePipe) command: DeleteSourceCommand,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            const key = requireIdempotencyKey(idempotencyKey);
            return toPublicSource(await this.sourcesPort.deleteSource({
                sourceId,
                baseRevisionId: command.baseRevisionId,
                idempotencyKey: key,
                actor: command.actor ?? null,
                reason: command.reason ?? null,
            }));
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Post("sources/:sourceId/test")
    @HttpCode(202)
    async testSource(
        @Param("sourceId") sourceId: string,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        const source = await this.sourcesPort.getSource(sourceId);
        if (!source) {
            throw new NotFoundException({
                code: "not_found",
                message: `Source not found: ${sourceId}`,
                retryable: false,
            });
        }
        const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
        const job = await this.sourcesPort.createProbeJob({
            sourceId,
            idempotencyKey: providedKey ?? `probe:${sourceId}:${randomUUID()}`,
        });
        this.logger?.info("job.queued", {
            jobId: job.id,
            sourceId: job.sourceId ?? sourceId,
            kind: job.kind,
            status: job.status,
        });
        return job;
    }

    @Post("source-config-probes")
    @HttpCode(202)
    async createSourceConfigProbe(
        @Body(sourceConfigProbePipe) command: SourceConfigProbeCommand,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            this.validateSourceDefinition(command);
            if (command.connectionId) {
                const connection = await this.sourcesPort.getConnection(command.connectionId);
                if (!connection) {
                    throw new NotFoundException({
                        code: "not_found",
                        message: `Connection not found: ${command.connectionId}`,
                        retryable: false,
                    });
                }
            }
            const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
            const job = await this.sourcesPort.createConfigProbeJob({
                command,
                idempotencyKey: providedKey ?? `config-probe:${randomUUID()}`,
            });
            this.logger?.info("job.queued", {
                jobId: job.id,
                kind: job.kind,
                status: job.status,
            });
            return job;
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Get("source-config-probes/:jobId")
    async sourceConfigProbe(@Param("jobId") jobId: string) {
        const result = await this.sourcesPort.getJob(jobId);
        if (!result || result.kind !== "source-config-probe") {
            throw new NotFoundException({
                code: "not_found",
                message: `Source config probe job not found: ${jobId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("collection-plans")
    async listCollectionPlans() {
        return this.sourcesPort.listCollectionPlans();
    }

    @Get("collection-plans/:planId")
    async collectionPlan(@Param("planId") planId: string) {
        const result = await this.sourcesPort.getCollectionPlan(planId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Collection plan not found: ${planId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Patch("collection-plans/:planId")
    async updateCollectionPlan(
        @Param("planId") planId: string,
        @Body(updateCollectionPlanPipe) input: UpdateCollectionPlanCommand,
    ) {
        try {
            if (input.enabled === true) {
                const plan = await this.sourcesPort.getCollectionPlan(planId);
                if (!plan) {
                    throw new NotFoundException({
                        code: "not_found",
                        message: `Collection plan not found: ${planId}`,
                        retryable: false,
                    });
                }
                const source = await this.sourcesPort.getSource(plan.sourceId);
                if (!source) {
                    throw new NotFoundException({
                        code: "not_found",
                        message: `Source not found: ${plan.sourceId}`,
                        retryable: false,
                    });
                }
                this.validateSourceDefinition({
                    sourceDefinitionRef: source.sourceDefinitionRef,
                    operationId: source.operationId,
                    config: source.config,
                });
            }
            return await this.sourcesPort.updateCollectionPlan(planId, input);
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Post("collection-plans/:planId/webhook-entry")
    async rotateCollectionPlanWebhookEntry(@Param("planId") planId: string) {
        try {
            return await this.sourcesPort.rotateCollectionPlanWebhookEntry(planId);
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Delete("collection-plans/:planId/webhook-entry")
    async revokeCollectionPlanWebhookEntry(@Param("planId") planId: string) {
        try {
            return await this.sourcesPort.revokeCollectionPlanWebhookEntry(planId);
        } catch (error) {
            mapDomainCommandError(error, "Source command failed.");
        }
    }

    @Post("sources/:sourceId/runs")
    async runSource(
        @Param("sourceId") sourceId: string,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        const source = await this.sourcesPort.getSource(sourceId);
        if (!source) {
            throw new NotFoundException({
                code: "not_found",
                message: `Source not found: ${sourceId}`,
                retryable: false,
            });
        }
        if (!source.enabled) {
            throw new ConflictException({
                code: "conflict",
                message: `Source is not enabled: ${sourceId}`,
                retryable: false,
            });
        }
        const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
        const key = providedKey ?? `manual:${sourceId}:${randomUUID()}`;
        if (this.workflowControl) {
            try {
                const envelope = await this.workflowControl.enqueue({
                    sourceId,
                    triggerKind: "manual",
                    idempotencyKey: key,
                });
                const result = toPublicWorkflowRun(envelope);
                this.logger?.info("workflow.run.queued", {
                    runId: result.id,
                    sourceId,
                    triggerKind: result.triggerKind,
                    status: result.status,
                });
                return result;
            } catch (error) {
                if (error instanceof WorkflowHostConflictError) {
                    throw new ConflictException({
                        code: "conflict",
                        message: error.message,
                        retryable: false,
                    });
                }
                throw error;
            }
        }
        const run = await this.sourcesPort.createQueuedRun({
            sourceId,
            triggerKind: "manual",
            idempotencyKey: key,
        });
        this.logger?.info("run.queued", {
            runId: run.id,
            sourceId: run.sourceId ?? sourceId,
            triggerKind: run.triggerKind,
            status: run.status,
        });
        return run;
    }
}
