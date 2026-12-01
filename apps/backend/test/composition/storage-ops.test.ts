import { describe, expect, it } from "vitest";

import { withRepository } from "../fixtures/storage-index.fixtures.js";

function firstPragmaValue(rows: ReadonlyArray<Record<string, unknown>>): unknown {
    return Object.values(rows[0] ?? {})[0];
}

describe("PrismaCosmosRepository storage ops (ADR-0019)", () => {
    it("reports storage occupancy with non-negative sizes and categories", async () => {
        await withRepository("storage-ops", async (repository) => {
            const stats = await repository.getStorageStats();
            expect(stats.databaseBytes).toBeGreaterThan(0);
            expect(stats.blobBytes).toBeGreaterThanOrEqual(0);
            expect(stats.cacheBytes).toBeGreaterThanOrEqual(0);
            expect(stats.categories.raw).toBeGreaterThanOrEqual(stats.databaseBytes);
            expect(stats.categories.user).toBe(stats.databaseBytes);
        });
    });

    it("configures SQLite WAL, busy_timeout, and foreign_keys on initialize", async () => {
        await withRepository("storage-ops-pragmas", async (_repository, prisma) => {
            const [journalRows, busyRows, fkRows] = await Promise.all([
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode"),
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA busy_timeout"),
                prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA foreign_keys"),
            ]);
            expect(String(firstPragmaValue(journalRows)).toLowerCase()).toBe("wal");
            expect(Number(firstPragmaValue(busyRows))).toBe(5000);
            expect(Number(firstPragmaValue(fkRows))).toBe(1);
        });
    });

    it("creates, lists and restores a database backup cleanly under WAL mode", async () => {
        await withRepository("storage-ops", async (repository, prisma) => {
            await repository.createSource({
                name: "种子来源",
                sourceDefinitionRef: "source.fixture-rss@1",
                operationId: "fetch",
                config: {},
            });

            const backup = await repository.createBackup();
            expect(backup.byteSize).toBeGreaterThan(0);

            const list = await repository.listBackups();
            expect(list).toHaveLength(1);
            expect(list[0]?.id).toBe(backup.id);

            // Write additional state into WAL after backup to verify restore drops post-backup WAL frames.
            await repository.createSource({
                name: "后续来源",
                sourceDefinitionRef: "source.fixture-rss@1",
                operationId: "fetch",
                config: {},
            });
            expect((await repository.listSources()).map((source) => source.name)).toContain("后续来源");

            await repository.restoreBackup(backup.id);
            // Restore creates a pre-restore protection backup.
            const after = await repository.listBackups();
            expect(after.length).toBeGreaterThanOrEqual(2);

            const restoredNames = (await repository.listSources()).map((source) => source.name);
            expect(restoredNames).toContain("种子来源");
            expect(restoredNames).not.toContain("后续来源");

            const journalRows = await prisma.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode");
            expect(String(firstPragmaValue(journalRows)).toLowerCase()).toBe("wal");
        });
    });

    it("rejects path traversal in restoreBackup with Backup not found", async () => {
        await withRepository("storage-ops-traversal", async (repository) => {
            await expect(repository.restoreBackup("../cosmos.sqlite")).rejects.toThrow("Backup not found");
        });
    });
});
