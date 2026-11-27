import type { HealthResponse } from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { PrismaClient } from "@prisma/client";
import type { RepositoryHealth } from "../../../shared/primitives/index.js";

export class PrismaEventsHealthAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly logger?: LoggerPort,
    ) {}

    async latestEventSequence(): Promise<number> {
        const result = await this.prisma.domainEvent.aggregate({
            _max: { sequence: true },
        });
        return result._max.sequence ?? 0;
    }

    async events(input: { afterSequence: number; limit: number }) {
        const events = await this.prisma.domainEvent.findMany({
            where: {
                sequence: { gt: input.afterSequence },
            },
            orderBy: { sequence: "asc" },
            take: input.limit,
        });
        return events.map((event) => ({
            id: String(event.sequence),
            type: event.type,
            version: event.version,
            occurredAt: event.occurredAt.toISOString(),
            payload: JSON.parse(event.payloadJson) as unknown,
        }));
    }

    async health(): Promise<RepositoryHealth> {
        try {
            await this.prisma.$queryRawUnsafe("SELECT 1");
        } catch (error) {
            this.logger?.error("storage.health.failed", { stage: "query" }, error);
            return {
                storageStatus: "failed",
                migrationStatus: "failed",
                workerStatus: "unknown",
            };
        }

        let heartbeat;
        try {
            heartbeat = await this.prisma.workerHeartbeat.findFirst({
                orderBy: { lastSeenAt: "desc" },
            });
        } catch (error) {
            this.logger?.error("storage.health.failed", { stage: "worker_heartbeat" }, error);
            return {
                storageStatus: "failed",
                migrationStatus: "ready",
                workerStatus: "unknown",
            };
        }
        const workerStatus: HealthResponse["workerStatus"] = !heartbeat
            ? "unknown"
            : heartbeat.status === "stopped"
                ? "stopped"
                : heartbeat.lastSeenAt.getTime() > Date.now() - 90_000
                    ? heartbeat.status as HealthResponse["workerStatus"]
                    : "stopped";

        return {
            storageStatus: "ready",
            migrationStatus: "ready",
            workerStatus,
        };
    }
}
