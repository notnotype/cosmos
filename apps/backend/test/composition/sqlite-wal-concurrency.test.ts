import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { PrismaCosmosRepository } from "../../src/composition/index.js";
import {
    materializeDatabase,
    releaseSchemaTemplates,
    sqliteUrl,
} from "../../src/shared/storage/schema-template.js";

const temporaryRoots: string[] = [];
const openRepositories = new Set<PrismaCosmosRepository>();

async function releaseRepository(repository: PrismaCosmosRepository): Promise<void> {
    if (!openRepositories.delete(repository)) {
        return;
    }
    await repository.close();
}

afterEach(async () => {
    await Promise.all([...openRepositories].map((repository) => releaseRepository(repository)));
    await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, {
        recursive: true,
        force: true,
    })));
});

afterAll(releaseSchemaTemplates);

function firstPragmaValue(rows: ReadonlyArray<Record<string, unknown>>): unknown {
    return Object.values(rows[0] ?? {})[0];
}

describe("SQLite WAL concurrency across independent repository instances", () => {
    it("allows concurrent writes and reads without SQLITE_BUSY across two independent clients", async () => {
        const root = await mkdtemp(join(tmpdir(), "cosmos-wal-concurrency-"));
        temporaryRoots.push(root);
        const databasePath = await materializeDatabase(root);

        const prismaA = new PrismaClient({ datasources: { db: { url: sqliteUrl(databasePath) } } });
        const prismaB = new PrismaClient({ datasources: { db: { url: sqliteUrl(databasePath) } } });
        const repoA = new PrismaCosmosRepository({ dataRoot: root, prisma: prismaA });
        const repoB = new PrismaCosmosRepository({ dataRoot: root, prisma: prismaB });
        openRepositories.add(repoA);
        openRepositories.add(repoB);

        await Promise.all([repoA.initialize(), repoB.initialize()]);

        const [journalA, journalB] = await Promise.all([
            prismaA.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode"),
            prismaB.$queryRawUnsafe<Array<Record<string, unknown>>>("PRAGMA journal_mode"),
        ]);
        expect(String(firstPragmaValue(journalA)).toLowerCase()).toBe("wal");
        expect(String(firstPragmaValue(journalB)).toLowerCase()).toBe("wal");

        const writeBatches = async () => {
            for (let index = 0; index < 20; index += 1) {
                const created = await repoA.createSource({
                    name: `并发来源-${index}`,
                    sourceDefinitionRef: "source.fixture-rss@1",
                    operationId: "fetch",
                    config: { batch: index },
                });
                await repoA.updateCollectionPlan(created.planId, {
                    enabled: true,
                    baseRevisionId: created.planRevisionId,
                });
            }
        };

        const readQueries = async () => {
            for (let index = 0; index < 40; index += 1) {
                const mode = index % 3;
                if (mode === 0) {
                    await repoB.listSources();
                } else if (mode === 1) {
                    await repoB.feed({ limit: 20 });
                } else {
                    await repoB.search({ limit: 20 });
                }
            }
        };

        await Promise.all([writeBatches(), readQueries()]);

        const [sourcesA, sourcesB] = await Promise.all([
            repoA.listSources(),
            repoB.listSources(),
        ]);
        expect(sourcesA).toHaveLength(20);
        expect(sourcesB).toHaveLength(20);
        expect(sourcesB.map((source) => source.name).sort()).toEqual(
            sourcesA.map((source) => source.name).sort(),
        );
    });
});
