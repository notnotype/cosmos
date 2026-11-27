import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Get,
    Headers,
    HttpCode,
    HttpException,
    HttpStatus,
    Inject,
    NotFoundException,
    Optional,
    Param,
    Patch,
    Post,
    Query,
    StreamableFile,
} from "@nestjs/common";
import { ZodError } from "zod";
import type { ConnectorStateExportQuery, ConnectorStateExportScope } from "@cosmos/api-views";
import type { Logger } from "@cosmos/logging";
import {
    ConnectionNotFoundError,
    ConnectionVersionConflictError,
    InvalidModelSelectionError,
} from "../../../shared/primitives/index.js";
import {
    exportFileName,
    mapDomainCommandError,
    parseWithSchema,
    requireIdempotencyKey,
    throwValidationError,
} from "../../../shared/http/index.js";
import type { CatalogPort } from "../../catalog/index.js";
import { ConnectionUpdateInvalidError } from "../application/connection-model-selection.js";
import type { ConnectionsHttpPort } from "../ports/sources-http.port.js";
import {
    connectorStateExportQueryPipe,
    connectorStateImportCommandSchema,
    createConnectionPipe,
    updateConnectionPipe,
    type CreateConnectionCommand,
    type UpdateConnectionCommand,
} from "../dto/sources.dto.js";

export const CONNECTIONS_HTTP_PORT = "COSMOS_CONNECTIONS_HTTP_PORT";

/**
 * 连接器状态导入件的体积上限：在契约层前置拦截超大 body。
 */
export const CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES = 64 * 1024;

function connectorStateScope(query: ConnectorStateExportQuery): ConnectorStateExportScope {
    if (query.namespace !== undefined) return { kind: "namespace", namespace: query.namespace };
    if (query.planId !== undefined) return { kind: "plan", planId: query.planId };
    if (query.connectionId !== undefined) return { kind: "connection", connectionId: query.connectionId };
    if (query.sourceId !== undefined) return { kind: "source", sourceId: query.sourceId };
    return { kind: "attributed" };
}

function connectionError(error: unknown): never {
    if (error instanceof ZodError) throwValidationError(error);
    if (error instanceof ConnectionNotFoundError) {
        throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
    }
    if (error instanceof ConnectionVersionConflictError) {
        throw new ConflictException({ code: error.code, message: error.message, retryable: false });
    }
    if (error instanceof InvalidModelSelectionError) {
        throw new ConflictException({ code: error.code, message: error.message, retryable: false });
    }
    if (error instanceof ConnectionUpdateInvalidError) {
        throw new BadRequestException({ code: error.code, message: error.message, retryable: false });
    }
    throw error;
}

@Controller()
export class ConnectionsController {
    constructor(
        @Inject(CONNECTIONS_HTTP_PORT)
        private readonly connectionsPort: ConnectionsHttpPort,
        @Optional()
        @Inject("COSMOS_CATALOG")
        private readonly catalog?: CatalogPort,
        @Optional()
        @Inject("COSMOS_LOGGER")
        private readonly logger?: Logger,
    ) {}

    private supportsAuthProbe(connectorId: string): boolean {
        return (this.catalog?.listSourceDefinitions() ?? []).some(
            (definition) => definition.connectorId === connectorId && definition.auth.probeSupported,
        );
    }

    @Get("connections")
    async listConnections() {
        return this.connectionsPort.listConnections();
    }

    @Get("connections/:connectionId")
    async connection(@Param("connectionId") connectionId: string) {
        const result = await this.connectionsPort.getConnection(connectionId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Connection not found: ${connectionId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("connections")
    async createConnection(@Body(createConnectionPipe) command: CreateConnectionCommand) {
        try {
            return await this.connectionsPort.createConnection(command);
        } catch (error) {
            connectionError(error);
        }
    }

    @Patch("connections/:connectionId")
    async updateConnection(
        @Param("connectionId") connectionId: string,
        @Body(updateConnectionPipe) command: UpdateConnectionCommand,
    ) {
        try {
            return await this.connectionsPort.updateConnection(connectionId, command);
        } catch (error) {
            connectionError(error);
        }
    }

    @Post("connections/:connectionId/removals")
    async deleteConnection(@Param("connectionId") connectionId: string) {
        try {
            await this.connectionsPort.deleteConnection(connectionId);
            return { ok: true, id: connectionId, action: "connection.deleted" };
        } catch (error) {
            connectionError(error);
        }
    }

    @Post("connections/:connectionId/probes")
    @HttpCode(202)
    async createConnectionProbe(
        @Param("connectionId") connectionId: string,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            const connection = await this.connectionsPort.getConnection(connectionId);
            if (!connection) {
                throw new NotFoundException({
                    code: "not_found",
                    message: `Connection not found: ${connectionId}`,
                    retryable: false,
                });
            }
            if (!this.supportsAuthProbe(connection.connectorId)) {
                throw new ConflictException({
                    code: "conflict",
                    message: `Connector does not support login probing: ${connection.connectorId}`,
                    retryable: false,
                });
            }
            const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
            const job = await this.connectionsPort.createConnectionProbeJob({
                connectionId,
                idempotencyKey: providedKey ?? `connection-probe:${randomUUID()}`,
            });
            this.logger?.info("job.queued", {
                jobId: job.id,
                kind: job.kind,
                status: job.status,
            });
            return job;
        } catch (error) {
            connectionError(error);
        }
    }

    @Get("connection-probes/:jobId")
    async connectionProbe(@Param("jobId") jobId: string) {
        const result = await this.connectionsPort.getJob(jobId);
        if (!result || result.kind !== "connection-probe") {
            throw new NotFoundException({
                code: "not_found",
                message: `Connection probe job not found: ${jobId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("connector-state/namespaces")
    async listConnectorStateNamespaces() {
        return this.connectionsPort.listConnectorStateNamespaces();
    }

    @Get("exports/connector-state")
    async exportConnectorState(@Query(connectorStateExportQueryPipe) query: ConnectorStateExportQuery) {
        try {
            const scope = connectorStateScope(query);
            const payload = await this.connectionsPort.exportConnectorState(scope);
            return new StreamableFile(
                Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8"),
                {
                    type: "application/json",
                    disposition: `attachment; filename="${exportFileName("cosmos-connector-state", payload.exportedAt)}"`,
                },
            );
        } catch (error) {
            mapDomainCommandError(error, "Connector state export failed.");
        }
    }

    /**
     * 先检查声明长度与序列化体积（64 KB 上限），再调用同一 `api-views` Zod schema 校验。
     */
    @Post("imports/connector-state")
    async importConnectorState(
        @Headers("content-length") contentLength?: string,
        @Body() body?: unknown,
    ) {
        const declaredLength = Number.parseInt(contentLength ?? "", 10);
        if (Number.isFinite(declaredLength) && declaredLength > CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES) {
            throw this.connectorStateImportTooLarge();
        }
        if (
            body !== undefined
            && Buffer.byteLength(JSON.stringify(body) ?? "", "utf8") > CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES
        ) {
            throw this.connectorStateImportTooLarge();
        }
        try {
            const command = parseWithSchema(connectorStateImportCommandSchema, body);
            return await this.connectionsPort.importConnectorState(command);
        } catch (error) {
            mapDomainCommandError(error, "Connector state import failed.");
        }
    }

    private connectorStateImportTooLarge(): HttpException {
        return new HttpException({
            code: "payload_too_large",
            message: `Connector state import must not exceed ${CONNECTOR_STATE_IMPORT_MAX_BODY_BYTES} bytes.`,
            retryable: false,
        }, HttpStatus.PAYLOAD_TOO_LARGE);
    }
}
