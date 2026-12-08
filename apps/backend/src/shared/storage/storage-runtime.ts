import { setTimeout as delay } from "node:timers/promises";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import { PrismaClient } from "@prisma/client";
import { FileBlobStore } from "./blob-store/index.js";
import type { SecretStorePort } from "./secret-store.port.js";
import { FileSecretStore } from "./secret-store.js";
import { recordSqlitePragmaFacts } from "./sqlite-diagnostics.js";
import { createPrismaClient, resolveStorageRoots, type StorageRoots } from "./storage-root.js";
import { PrismaUnitOfWork, type UnitOfWork } from "./unit-of-work.js";

export const DEFAULT_SQLITE_BUSY_TIMEOUT_MS = 5_000;
const SQLITE_WAL_TRANSITION_MAX_ATTEMPTS = 10;
const SQLITE_WAL_TRANSITION_BASE_DELAY_MS = 25;

function isSqliteBusyError(error: unknown): boolean {
    if (!error || typeof error !== "object") {
        return false;
    }
    const candidate = error as {
        message?: unknown;
        meta?: { code?: unknown; message?: unknown };
    };
    const metaCode = candidate.meta?.code;
    if (metaCode === "5" || metaCode === 5) {
        return true;
    }
    const text = `${typeof candidate.message === "string" ? candidate.message : ""} ${typeof candidate.meta?.message === "string" ? candidate.meta.message : ""}`;
    return /database is locked|sqlite_busy/i.test(text);
}

export interface SqlitePragmaResult {
    journalMode: string;
    busyTimeoutMs: number;
    foreignKeys: boolean;
}

export async function configureSqlitePragmas(
    prisma: PrismaClient,
    busyTimeoutMs = DEFAULT_SQLITE_BUSY_TIMEOUT_MS,
): Promise<SqlitePragmaResult> {
    if (!Number.isSafeInteger(busyTimeoutMs) || busyTimeoutMs < 0) {
        throw new RangeError(`Invalid SQLite busy_timeout: ${String(busyTimeoutMs)}`);
    }
    // busy_timeout must precede journal_mode=WAL, and journal_mode=WAL must retry on
    // SQLITE_BUSY: simultaneous API/Worker cold starts on a DELETE-mode DB can hit
    // SQLite's immediate SHARED->EXCLUSIVE deadlock abort without waiting for busy_timeout.
    await prisma.$queryRawUnsafe(`PRAGMA busy_timeout = ${busyTimeoutMs}`);
    let journalRows: Array<Record<string, unknown>> = [];
    for (let attempt = 1; ; attempt += 1) {
        try {
            journalRows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>(
                "PRAGMA journal_mode = WAL",
            );
            break;
        } catch (error) {
            if (!isSqliteBusyError(error) || attempt >= SQLITE_WAL_TRANSITION_MAX_ATTEMPTS) {
                throw error;
            }
            await delay(SQLITE_WAL_TRANSITION_BASE_DELAY_MS * attempt);
        }
    }
    await prisma.$executeRawUnsafe("PRAGMA foreign_keys = ON");

    const rawJournalMode = Object.values(journalRows[0] ?? {})[0];
    const journalMode = typeof rawJournalMode === "string" ? rawJournalMode.toLowerCase() : "";
    if (journalMode !== "wal" && journalMode !== "memory") {
        throw new Error(`Expected SQLite journal_mode to be "wal" or "memory", got: ${String(rawJournalMode)}`);
    }

    return {
        journalMode,
        busyTimeoutMs,
        foreignKeys: true,
    };
}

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
            logger: options.logger,
        });
        this.uow = new PrismaUnitOfWork(this.prisma);
        this.logger = options.logger;
    }

    async initialize(): Promise<void> {
        const startedAt = Date.now();
        this.logger?.info("storage.initialize.started");
        try {
            if (this.secrets instanceof FileSecretStore) {
                await this.secrets.verifyConfiguration();
            }
            await this.prisma.$connect();
            await configureSqlitePragmas(this.prisma);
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
