import type {
    ConnectionInstance,
    ConnectionStatus,
    CreateConnectionCommand,
    UpdateConnectionCommand,
} from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    ConnectionNotFoundError,
    ConnectionVersionConflictError,
} from "../../../shared/primitives/index.js";
import { requirePrismaTx, type SecretStorePort, type UnitOfWork } from "../../../shared/storage/index.js";
import { resolveModelConnectionWrite } from "../application/connection-model-selection.js";

export function toConnectionSnapshot(connection: Prisma.ConnectionInstanceGetPayload<{}>): ConnectionInstance {
    return {
        id: connection.id,
        name: connection.name,
        connectorId: connection.connectorId,
        account: connection.account,
        scopeJson: connection.scopeJson,
        configJson: connection.configJson,
        status: connection.status as ConnectionInstance["status"],
        secretRef: connection.secretRef,
        lastError: connection.lastError,
        lastCheckedAt: connection.lastCheckedAt?.toISOString() ?? null,
        modelId: null,
        version: connection.version,
        createdAt: connection.createdAt.toISOString(),
        updatedAt: connection.updatedAt.toISOString(),
    };
}

export class PrismaConnectionsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly secrets: SecretStorePort,
        private readonly logger?: LoggerPort,
    ) {}

    async createConnection(input: CreateConnectionCommand): Promise<ConnectionInstance> {
        const connection = await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            return db.connectionInstance.create({
                data: {
                    name: input.name,
                    connectorId: input.connectorId,
                    account: input.account ?? null,
                    scopeJson: input.scopeJson ?? null,
                    configJson: input.configJson ?? null,
                    secretRef: input.secretRef ?? null,
                },
            });
        });
        return toConnectionSnapshot(connection);
    }

    async listConnections(): Promise<readonly ConnectionInstance[]> {
        const connections = await this.prisma.connectionInstance.findMany({
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        return connections.map((connection) => toConnectionSnapshot(connection));
    }

    async getConnection(connectionId: string): Promise<ConnectionInstance | null> {
        const connection = await this.prisma.connectionInstance.findUnique({
            where: { id: connectionId },
        });
        return connection ? toConnectionSnapshot(connection) : null;
    }

    async updateConnection(connectionId: string, input: UpdateConnectionCommand): Promise<ConnectionInstance> {
        const updated = await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            const current = await db.connectionInstance.findUnique({ where: { id: connectionId } });
            if (!current) throw new ConnectionNotFoundError(connectionId);
            const write = resolveModelConnectionWrite(toConnectionSnapshot(current), input);
            const result = await db.connectionInstance.updateMany({
                where: { id: connectionId, version: current.version },
                data: {
                    ...(write.name !== undefined ? { name: write.name } : {}),
                    ...(write.status !== undefined ? { status: write.status } : {}),
                    ...(input.configJson !== undefined ? { configJson: input.configJson } : {}),
                    ...(input.secretRef !== undefined ? { secretRef: input.secretRef } : {}),
                    ...(input.lastError !== undefined ? { lastError: input.lastError } : {}),
                    version: { increment: 1 },
                },
            });
            if (result.count === 0) {
                throw new ConnectionVersionConflictError(connectionId, input.expectedVersion ?? current.version);
            }
            const fresh = await db.connectionInstance.findUnique({ where: { id: connectionId } });
            if (!fresh) throw new ConnectionNotFoundError(connectionId);
            return fresh;
        });
        return toConnectionSnapshot(updated);
    }

    async recordConnectionProbe(
        connectionId: string,
        result: {
            status: ConnectionStatus;
            account: string | null;
            lastError: string | null;
            checkedAt: string;
        },
    ): Promise<ConnectionInstance> {
        const current = await this.prisma.connectionInstance.findUnique({
            where: { id: connectionId },
            select: { id: true },
        });
        if (!current) throw new ConnectionNotFoundError(connectionId);
        const updated = await this.prisma.connectionInstance.update({
            where: { id: connectionId },
            data: {
                status: result.status,
                account: result.account,
                lastError: result.lastError,
                lastCheckedAt: new Date(result.checkedAt),
            },
        });
        return toConnectionSnapshot(updated);
    }

    async deleteConnection(connectionId: string): Promise<boolean> {
        const connection = await this.prisma.connectionInstance.findUnique({
            where: { id: connectionId },
            select: { secretRef: true },
        });
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            await db.sourceInstance.updateMany({
                where: { connectionId },
                data: { connectionId: null },
            });
            await db.connectionInstance.delete({ where: { id: connectionId } });
        });
        const secretRef = connection?.secretRef;
        if (secretRef) {
            try {
                await this.secrets.delete(secretRef);
            } catch (error) {
                this.logger?.warn("connection.secret.delete_failed", {
                    connectionId,
                    secretRef,
                    message: error instanceof Error ? error.message : String(error),
                });
            }
        }
        return true;
    }
}
