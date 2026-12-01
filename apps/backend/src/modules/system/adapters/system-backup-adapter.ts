import { copyFile, mkdir, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BackupSnapshot, StorageStats } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { configureSqlitePragmas, resolveContainedPath, type StorageRoots } from "../../../shared/storage/index.js";
import type { StorageStatsReaderPort } from "../ports/system-readers.port.js";

async function fileSize(path: string): Promise<number> {
    const info = await stat(path).catch(() => null);
    return info?.isFile() ? info.size : 0;
}

function isTransientFileLockError(error: unknown): boolean {
    if (!error || typeof error !== "object" || !("code" in error)) {
        return false;
    }
    return error.code === "EBUSY" || error.code === "EPERM";
}

async function retryOnTransientFileLock(operation: () => Promise<void>): Promise<void> {
    const maxAttempts = 5;
    const delayMs = 50;
    for (let attempt = 1; ; attempt += 1) {
        try {
            await operation();
            return;
        } catch (error) {
            if (!isTransientFileLockError(error) || attempt >= maxAttempts) {
                throw error;
            }
            await delay(delayMs);
        }
    }
}

async function directorySize(dir: string): Promise<{ bytes: number; fileCount: number }> {
    let entries;
    try {
        entries = await readdir(dir, { withFileTypes: true });
    } catch {
        return { bytes: 0, fileCount: 0 };
    }
    let bytes = 0;
    let fileCount = 0;
    for (const entry of entries) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            const sub = await directorySize(full);
            bytes += sub.bytes;
            fileCount += sub.fileCount;
        } else if (entry.isFile()) {
            const info = await stat(full).catch(() => null);
            if (info) {
                bytes += info.size;
                fileCount += 1;
            }
        }
    }
    return { bytes, fileCount };
}

export class PrismaSystemBackupAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly roots: StorageRoots,
        private readonly statsReader: StorageStatsReaderPort,
    ) {}

    async getStorageStats(): Promise<StorageStats> {
        const [mainDbBytes, walBytes, shmBytes, blob, artifact, cache, log, secret, cleanableBytes] = await Promise.all([
            fileSize(this.roots.databasePath),
            fileSize(`${this.roots.databasePath}-wal`),
            fileSize(`${this.roots.databasePath}-shm`),
            directorySize(this.roots.blobRoot),
            directorySize(this.roots.artifactRoot),
            directorySize(this.roots.cacheRoot),
            directorySize(this.roots.logRoot),
            directorySize(this.roots.secretRoot),
            this.statsReader.getCleanableAssetBytes(),
        ]);
        const databaseBytes = mainDbBytes + walBytes + shmBytes;

        return {
            databaseBytes,
            blobBytes: blob.bytes,
            blobFileCount: blob.fileCount,
            artifactBytes: artifact.bytes,
            cacheBytes: cache.bytes,
            logBytes: log.bytes,
            secretBytes: secret.bytes,
            categories: {
                raw: blob.bytes + databaseBytes,
                user: databaseBytes,
                rebuildable: cache.bytes + log.bytes,
                cleanable: cleanableBytes,
            },
            snapshotAt: new Date().toISOString(),
        };
    }

    async listBackups(): Promise<readonly BackupSnapshot[]> {
        const dir = join(this.roots.dataRoot, "backups");
        let entries: string[] = [];
        try {
            entries = await readdir(dir);
        } catch {
            return [];
        }
        const snapshots: BackupSnapshot[] = [];
        for (const name of entries) {
            if (!name.endsWith(".sqlite")) continue;
            const info = await stat(join(dir, name)).catch(() => null);
            if (!info || !info.isFile()) continue;
            snapshots.push({
                id: name,
                name,
                byteSize: info.size,
                createdAt: info.birthtime.toISOString(),
            });
        }
        return snapshots.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    }

    async createBackup(): Promise<BackupSnapshot> {
        const now = new Date();
        const name = `backup-${now.toISOString().replaceAll(":", "-").replaceAll(".", "-")}.sqlite`;
        const dir = join(this.roots.dataRoot, "backups");
        await mkdir(dir, { recursive: true });
        const target = join(dir, name);
        await this.prisma.$executeRawUnsafe(`VACUUM INTO '${target.replaceAll("\\", "/")}'`);
        const info = await stat(target);
        return {
            id: name,
            name,
            byteSize: info.size,
            createdAt: info.birthtime.toISOString(),
        };
    }

    async restoreBackup(backupId: string): Promise<void> {
        const dir = join(this.roots.dataRoot, "backups");
        let source: string;
        try {
            source = resolveContainedPath(dir, backupId);
        } catch {
            throw new Error(`Backup not found: ${backupId}`);
        }
        const sourceInfo = await stat(source).catch(() => null);
        if (!sourceInfo || !sourceInfo.isFile()) {
            throw new Error(`Backup not found: ${backupId}`);
        }
        const now = new Date();
        const preRestore = join(dir, `pre-restore-${now.toISOString().replaceAll(":", "-").replaceAll(".", "-")}.sqlite`);
        await this.prisma.$executeRawUnsafe(`VACUUM INTO '${preRestore.replaceAll("\\", "/")}'`);
        // Disconnect and purge -wal/-shm before overwriting the main DB so stale WAL frames never replay onto the restored file.
        await this.prisma.$queryRawUnsafe("PRAGMA wal_checkpoint(TRUNCATE)").catch(() => undefined);
        await this.prisma.$disconnect();
        try {
            await retryOnTransientFileLock(async () => {
                await rm(`${this.roots.databasePath}-wal`, { force: true });
                await rm(`${this.roots.databasePath}-shm`, { force: true });
                await copyFile(source, this.roots.databasePath);
            });
        } finally {
            await this.prisma.$connect();
            await configureSqlitePragmas(this.prisma);
        }
    }
}
