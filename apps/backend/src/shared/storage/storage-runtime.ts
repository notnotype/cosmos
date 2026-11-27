import type { LoggerPort } from "@cosmos/plugin-sdk";
import { PrismaClient } from "@prisma/client";
import { FileBlobStore } from "./blob-store/index.js";
import type { SecretStorePort } from "./secret-store.port.js";
import { FileSecretStore } from "./secret-store.js";
import { recordSqlitePragmaFacts } from "./sqlite-diagnostics.js";
import { createPrismaClient, resolveStorageRoots, type StorageRoots } from "./storage-root.js";
import { PrismaUnitOfWork, type UnitOfWork } from "./unit-of-work.js";

export interface BackendStorageRuntimeOptions {
    dataRoot?: string;
    prisma?: PrismaClient;
    blobs?: FileBlobStore;
    secrets?: SecretStorePort;
    logger?: LoggerPort;
}

/**
 * 后端共享存储运行时：持有 PrismaClient、UnitOfWork、BlobStore 与 SecretStore。
 * 不承载任何业务仓储或表写入逻辑，所有业务表归各模块 adapters/。
 */
export class BackendStorageRuntime {
    readonly roots: StorageRoots;
    readonly prisma: PrismaClient;
    readonly blobs: FileBlobStore;
    readonly secrets: SecretStorePort;
    readonly uow: UnitOfWork;
    readonly logger?: LoggerPort;

    constructor(options: BackendStorageRuntimeOptions = {}) {
        this.roots = resolveStorageRoots(options.dataRoot);
        this.prisma = options.prisma ?? createPrismaClient(this.roots.dataRoot);
        this.blobs = options.blobs ?? new FileBlobStore({
            root: this.roots.blobRoot,
        });
        this.secrets = options.secrets ?? new FileSecretStore({
            root: this.roots.secretRoot,
        });
        this.uow = new PrismaUnitOfWork(this.prisma);
        this.logger = options.logger;
    }

    async initialize(): Promise<void> {
        const startedAt = Date.now();
        this.logger?.info("storage.initialize.started");
        try {
            await this.prisma.$connect();
            await recordSqlitePragmaFacts(this.prisma);
            await this.prisma.$executeRawUnsafe(`
                CREATE VIRTUAL TABLE IF NOT EXISTS entry_search USING fts5(
                    entry_id UNINDEXED,
                    title,
                    content_text,
                    tokenize = 'unicode61'
                )
            `);
            this.logger?.info("storage.initialize.completed", {
                durationMs: Date.now() - startedAt,
            });
        } catch (error) {
            this.logger?.error("storage.initialize.failed", {
                durationMs: Date.now() - startedAt,
            }, error);
            throw error;
        }
    }

    async close(): Promise<void> {
        this.logger?.debug("storage.close.started");
        try {
            await this.prisma.$disconnect();
            this.logger?.debug("storage.close.completed");
        } catch (error) {
            this.logger?.error("storage.close.failed", {}, error);
            throw error;
        }
    }
}
