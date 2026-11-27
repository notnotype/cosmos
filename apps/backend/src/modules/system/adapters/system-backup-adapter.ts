import { copyFile, mkdir, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BackupSnapshot, StorageStats } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import type { StorageRoots } from "../../../shared/storage/index.js";
import type { StorageStatsReaderPort } from "../ports/system-readers.port.js";

async function fileSize(path: string): Promise<number> {
    const info = await stat(path).catch(() => null);
    return info?.isFile() ? info.size : 0;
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
        const [databaseBytes, blob, artifact, cache, log, secret, cleanableBytes] = await Promise.all([
            fileSize(this.roots.databasePath),
            directorySize(this.roots.blobRoot),
            directorySize(this.roots.artifactRoot),
            directorySize(this.roots.cacheRoot),
            directorySize(this.roots.logRoot),
            directorySize(this.roots.secretRoot),
            this.statsReader.getCleanableAssetBytes(),
        ]);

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
        const source = join(dir, backupId);
        const sourceInfo = await stat(source).catch(() => null);
        if (!sourceInfo || !sourceInfo.isFile()) {
            throw new Error(`Backup not found: ${backupId}`);
        }
        const now = new Date();
        const preRestore = join(dir, `pre-restore-${now.toISOString().replaceAll(":", "-").replaceAll(".", "-")}.sqlite`);
        await this.prisma.$executeRawUnsafe(`VACUUM INTO '${preRestore.replaceAll("\\", "/")}'`);
        await copyFile(source, this.roots.databasePath);
    }
}
