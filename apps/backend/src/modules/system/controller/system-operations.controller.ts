import "reflect-metadata";
import { Controller, Get, Inject, NotFoundException, Param, Post, StreamableFile } from "@nestjs/common";
import type { HealthResponse } from "@cosmos/api-views";
import { exportFileName } from "../../../shared/http/index.js";
import type { SystemOperationsPort } from "../ports/system-operations.port.js";

export const SYSTEM_OPERATIONS_PORT = "COSMOS_SYSTEM_OPERATIONS";

@Controller()
export class SystemOperationsController {
    constructor(
        @Inject(SYSTEM_OPERATIONS_PORT)
        private readonly operations: SystemOperationsPort,
    ) {}

    @Get("health")
    async health(): Promise<HealthResponse> {
        return this.operations.health();
    }

    @Get("capabilities")
    capabilities() {
        return {
            productProtocolVersion: "1",
            workerProtocolVersions: ["1"],
            features: {
                sourceDefinitions: { status: "enabled", version: "1" },
                workflowDefinitions: { status: "enabled", version: "1" },
                actionDefinitions: { status: "enabled", version: "1" },
                workflowIngest: { status: "enabled", version: "1" },
            },
            limits: {
                maxPageSize: 100,
                maxInlineValueBytes: 64 * 1024,
                maxUploadBytes: null,
                sseReplayLimit: Number(process.env.COSMOS_SSE_REPLAY_LIMIT ?? "100"),
            },
            serverTime: new Date().toISOString(),
        };
    }

    @Get("storage-stats")
    async storageStats() {
        return this.operations.getStorageStats();
    }

    @Get("backups")
    async listBackups() {
        return this.operations.listBackups();
    }

    @Post("backups")
    async createBackup() {
        return this.operations.createBackup();
    }

    @Post("backups/:backupId/restores")
    async restoreBackup(@Param("backupId") backupId: string) {
        try {
            await this.operations.restoreBackup(backupId);
            return { ok: true, id: backupId, action: "backup.restored" };
        } catch (error) {
            if (error instanceof Error && error.message.startsWith("Backup not found")) {
                throw new NotFoundException({ code: "not_found", message: error.message, retryable: false });
            }
            throw error;
        }
    }

    /**
     * 用户数据导出（LIB-008 / OPS-004）。以附件下载返回：文件名带导出时间，
     * 用户存下来即可长期保存；这是只读 Query，不落盘、不改状态。
     */
    @Get("exports/user-data")
    async exportUserData() {
        const payload = await this.operations.exportUserData();
        return new StreamableFile(
            Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, "utf8"),
            {
                type: "application/json",
                disposition: `attachment; filename="${exportFileName("cosmos-user-data", payload.exportedAt)}"`,
            },
        );
    }
}
