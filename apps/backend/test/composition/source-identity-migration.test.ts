import { cp, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { withTestDatabase } from "../fixtures/storage-index.fixtures.js";

const legacyMigrations = [
    "20260808003247_phase1_foundation",
    "20260808150000_collector_jobs",
    "20260810020829_normalized_content_model",
    "20260813160000_workflow_run_backend",
    "20260814090000_workflow_activity_host",
    "20260815090000_workflow_ingest",
    "20260818000000_workflow_run_source_projection",
] as const;
// Identity cutover must run against the legacy schema; the activation-result
// column lands after it so suites always deploy migrations in real order.
const identityMigration = "20260824000000_source_identity_revision";
const activationResultMigration = "20260824100000_source_activation_result_snapshot";
const currentMigrations = [
    ...legacyMigrations,
    identityMigration,
    activationResultMigration,
] as const;

describe("Source identity migration", () => {
    it("backfills known legacy kinds and preserves enabled state", async () => {
        await withTestDatabase("source-migration-known", async (database) => {
            const legacySchema = await createMigrationWorkspace(database.root, legacyMigrations);
            database.deploy(legacySchema);

            const client = database.openClient();
            await client.$executeRawUnsafe(`
                INSERT INTO "SourceInstance" ("id", "name", "kind", "configJson", "enabled", "createdAt", "updatedAt")
                VALUES
                    ('source-rss', 'RSS', 'rss', '{}', 1, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z'),
                    ('source-fixture', 'Fixture', 'fixture-rss', '{}', 0, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z'),
                    ('source-bilibili', 'Bilibili', 'bilibili', '{}', 1, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z'),
                    ('source-aihot', 'AI HOT', 'aihot', '{}', 0, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z')
            `);
            await client.$disconnect();

            const currentSchema = await createMigrationWorkspace(database.root, currentMigrations);
            database.deploy(currentSchema);
            const migrated = database.openClient();
            const sources = await migrated.sourceInstance.findMany({
                orderBy: { id: "asc" },
                select: {
                    id: true,
                    kind: true,
                    sourceDefinitionRef: true,
                    operationId: true,
                    enabled: true,
                    revision: true,
                },
            });
            await migrated.$disconnect();

            expect(sources).toEqual([
                {
                    id: "source-aihot",
                    kind: "aihot",
                    sourceDefinitionRef: "source.aihot@1",
                    operationId: "fetch",
                    enabled: false,
                    revision: 1,
                },
                {
                    id: "source-bilibili",
                    kind: "bilibili",
                    sourceDefinitionRef: "source.bilibili@1",
                    operationId: "fetch",
                    enabled: true,
                    revision: 1,
                },
                {
                    id: "source-fixture",
                    kind: "fixture-rss",
                    sourceDefinitionRef: "source.fixture-rss@1",
                    operationId: "fetch",
                    enabled: false,
                    revision: 1,
                },
                {
                    id: "source-rss",
                    kind: "rss",
                    sourceDefinitionRef: "source.rss@1",
                    operationId: "fetch",
                    enabled: true,
                    revision: 1,
                },
            ]);
        });
    });

    it("blocks unknown legacy kinds before replacing the source table", async () => {
        await withTestDatabase("source-migration-unknown", async (database) => {
            const legacySchema = await createMigrationWorkspace(database.root, legacyMigrations);
            database.deploy(legacySchema);

            const client = database.openClient();
            await client.$executeRawUnsafe(`
                INSERT INTO "SourceInstance" ("id", "name", "kind", "configJson", "enabled", "createdAt", "updatedAt")
                VALUES ('source-unknown', 'Unknown', 'future-connector', '{}', 1, '2026-08-24T00:00:00.000Z', '2026-08-24T00:00:00.000Z')
            `);
            await client.$disconnect();

            const currentSchema = await createMigrationWorkspace(database.root, currentMigrations);
            expect(() => database.deploy(currentSchema)).toThrow();

            const unchanged = database.openClient();
            const columns = await unchanged.$queryRawUnsafe<readonly { name: string }[]>(
                "PRAGMA table_info(\"SourceInstance\")",
            );
            const rows = await unchanged.$queryRawUnsafe<readonly { id: string; kind: string; enabled: number }[]>(
                "SELECT \"id\", \"kind\", \"enabled\" FROM \"SourceInstance\"",
            );
            await unchanged.$disconnect();

            expect(columns.map((column) => column.name)).not.toContain("sourceDefinitionRef");
            expect(rows).toEqual([{ id: "source-unknown", kind: "future-connector", enabled: true }]);
        });
    });
});

async function createMigrationWorkspace(root: string, names: readonly string[]): Promise<string> {
    const sourceRoot = resolve(process.cwd(), "apps/backend/prisma");
    const targetRoot = join(root, `prisma-${names.length}`);
    const targetMigrations = join(targetRoot, "migrations");
    await mkdir(targetMigrations, { recursive: true });
    await cp(join(sourceRoot, "schema.prisma"), join(targetRoot, "schema.prisma"));
    await cp(
        join(sourceRoot, "migrations", "migration_lock.toml"),
        join(targetMigrations, "migration_lock.toml"),
    );
    await Promise.all(names.map((name) => cp(
        join(sourceRoot, "migrations", name),
        join(targetMigrations, name),
        { recursive: true },
    )));
    return join(targetRoot, "schema.prisma");
}
