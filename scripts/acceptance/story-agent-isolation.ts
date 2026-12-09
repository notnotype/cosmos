import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { PrismaClient } from "@prisma/client";
import { FileSecretStore, PrismaCosmosRepository } from "@cosmos/backend";
import { resolvePrismaCliPath } from "../../apps/backend/src/shared/storage/prisma-cli.js";
import type { SecretStorePort } from "@cosmos/backend";

export const repositoryRoot = resolve(import.meta.dirname, "../..");
// This immutable commit supplies the base 43 migrations; schema-snapshot-manifest.json identifies the explicit working-tree overlay.
export const snapshotCommit = "7ca568a91c57fba7bd8256727662936143b63a14";

/**
 * 快照 commit 必须真的在本地对象库里，否则下面每条用例都会以
 * `Command failed: git ls-tree` 失败——那既看不出是环境问题，也看不出该怎么修。
 * 浅克隆（`actions/checkout` 默认 fetch-depth: 1）与新机器未拉全历史都会命中这里，
 * 所以 CI 的 Quality job 显式用 fetch-depth: 0；本地报这条错就 `git fetch --unshallow`。
 */
function requireSnapshotCommit(): void {
    try {
        execFileSync("git", ["cat-file", "-e", `${snapshotCommit}^{commit}`], {
            cwd: repositoryRoot,
            stdio: "ignore",
        });
    } catch {
        throw new Error(
            `Story acceptance 需要快照 commit ${snapshotCommit.slice(0, 7)}，但本地对象库里没有它。`
            + "浅克隆请先 git fetch --unshallow；CI 的 Quality job 需要 fetch-depth: 0。",
        );
    }
}

const historicalSchemaPrefix = "packages/storage-prisma/prisma";
const workingSchemaPrefix = "apps/backend/prisma";
const overlayMigrationNames = [
    "20261111080000_task_42_cache_tiered_pricing",
    "20261112090000_task_42_story_agent_timeout",
    "20261119150000_story_deep_read_artifact",
    "20261201180000_collection_plan_knowledge_policy",
    "20261202100000_workspace_v1",
    "20261202140000_read_state_v1",
    "20261203100000_drop_legacy_run_step",
    "20261204100000_workspace_refresh_policy",
    "20261209100000_workspace_custom_html_sandbox",
] as const;

export async function prepareStoryIsolation() {
    requireSnapshotCommit();
    const parent = join(repositoryRoot, ".agent", "tmp");
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(join(parent, "task40-story-"));
    let repository: PrismaCosmosRepository | undefined;
    try {
        const files = execFileSync("git", ["ls-tree", "-r", "--name-only", snapshotCommit, "--", historicalSchemaPrefix],
            { cwd: repositoryRoot, encoding: "utf8" }).trim().split(/\r?\n/);
        const baseMigrations = files.filter((file) => file.endsWith("/migration.sql")).sort();
        if (baseMigrations.length !== 43 || !baseMigrations.at(-1)?.includes("/20261106085039_task_41_connection_agent_separation/")) {
            throw new Error("Re-audit the immutable Story acceptance migration boundary.");
        }
        for (const file of files) {
            if (!file.startsWith(`${historicalSchemaPrefix}/`) || file.includes("..")) throw new Error("Invalid schema snapshot path");
            const destination = join(root, "snapshot", file);
            await mkdir(dirname(destination), { recursive: true });
            await writeFile(destination, execFileSync("git", ["show", `${snapshotCommit}:${file}`], { cwd: repositoryRoot }));
        }
        const overlays = [];
        for (const path of ["schema.prisma", ...overlayMigrationNames.map((name) => `migrations/${name}/migration.sql`)]) {
            const bytes = await readFile(join(repositoryRoot, workingSchemaPrefix, path));
            const destination = join(root, "snapshot", historicalSchemaPrefix, path);
            await mkdir(dirname(destination), { recursive: true });
            await writeFile(destination, bytes);
            overlays.push({ path, sha256: createHash("sha256").update(bytes).digest("hex") });
        }
        await writeFile(join(root, "schema-snapshot-manifest.json"), JSON.stringify({
            baseCommit: snapshotCommit, overlayMigrationNames, overlaySource: "current-working-tree", overlays,
        }, null, 2));
        const dataRoot = join(root, "data");
        await mkdir(dataRoot);
        const databaseUrl = `file:${join(dataRoot, "cosmos.sqlite").replaceAll("\\", "/")}`;
        execFileSync(process.execPath, [resolvePrismaCliPath(), "migrate", "deploy", "--schema",
            join(root, "snapshot", historicalSchemaPrefix, "schema.prisma")],
        { cwd: repositoryRoot, env: { ...process.env, DATABASE_URL: databaseUrl }, stdio: "ignore" });
        const secretRefs = new Set<string>();
        const filesStore = new FileSecretStore({ root: join(dataRoot, "secrets") });
        // Opaque refs contain colons; literal Windows paths would create NTFS alternate streams.
        const fileRef = (ref: string) => createHash("sha256").update(ref).digest("hex");
        const secrets: SecretStorePort = {
            put: async (ref, value) => { secretRefs.add(ref); await filesStore.put(fileRef(ref), value); },
            read: (ref) => filesStore.read(fileRef(ref)), delete: (ref) => filesStore.delete(fileRef(ref)),
        };
        repository = new PrismaCosmosRepository({ dataRoot, secrets,
            prisma: new PrismaClient({ datasources: { db: { url: databaseUrl } } }) });
        await repository.initialize();
        return { root, repository, secretRefs };
    } catch {
        try { await repository?.close(); }
        finally {
            if (dirname(resolve(root)) !== parent || !basename(root).startsWith("task40-story-")) throw new Error("Unexpected isolation cleanup path");
            await rm(root, { recursive: true, force: true });
        }
        throw new Error("Isolated preparation failed.");
    }
}
