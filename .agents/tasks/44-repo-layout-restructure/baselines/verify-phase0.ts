import fs from "node:fs";
import path from "node:path";
import { execSync, execFileSync } from "node:child_process";

const BASE_DIR = path.resolve(import.meta.dirname);
const REPO_ROOT = path.resolve(BASE_DIR, "../../../..");

function readJson<T>(name: string): T {
    return JSON.parse(fs.readFileSync(path.join(BASE_DIR, name), "utf8")) as T;
}

function assertEq<T>(label: string, actual: T, expected: T, errors: string[]): void {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    if (a !== e) {
        errors.push(`[FAIL] ${label}: expected ${e}, got ${a}`);
    }
}

function gitLines(args: string): string[] {
    return execSync(`git ${args}`, { cwd: REPO_ROOT, encoding: "utf8" })
        .split(/\r?\n/)
        .filter(Boolean);
}

function main(): void {
    const errors: string[] = [];

    // 1. Root whitelist vs live tracked entries
    const rootDoc = readJson<{
        summary: { currentTrackedTotal: number };
        currentEntries: Array<{ name: string; tracked: boolean }>;
    }>("root-whitelist.json");
    const liveTrackedRoot = [...new Set(gitLines("ls-files").map((p) => p.split("/")[0]))]
        .map((n) => (fs.statSync(path.join(REPO_ROOT, n)).isDirectory() ? `${n}/` : n))
        .sort();
    const expectedTrackedRoot = rootDoc.currentEntries
        .filter((e) => e.tracked)
        .map((e) => e.name)
        .sort();
    assertEq("root tracked count", liveTrackedRoot.length, rootDoc.summary.currentTrackedTotal, errors);
    assertEq("root tracked entries", liveTrackedRoot, expectedTrackedRoot, errors);

    // 2. Live NestJS 8 controllers / 160 routes zero-diff check
    const routesDoc = readJson<{
        summary: { controllerCount: number; totalRoutes: number; duplicateCount: number };
        routes: Array<{ key: string; controller: string; handler: string; isSse: boolean; prefixExcluded: boolean }>;
    }>("routes-snapshot.json");
    const extractor = `
import "reflect-metadata";
import { RequestMethod } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA, SSE_METADATA } from "@nestjs/common/constants";
import { MetadataScanner } from "@nestjs/core";
import { AppModule } from "./apps/api/src/app.module.ts";
import { WEBHOOK_ENTRY_ROUTE_PATH } from "./apps/api/src/hook.controller.ts";

function collectModules(mod, seen = new Set()) {
  if (!mod || seen.has(mod)) return [];
  const target = typeof mod === "function" ? mod : mod.module;
  if (!target || seen.has(target)) return [];
  seen.add(target);
  const imports = Reflect.getMetadata("imports", target) ?? [];
  const dynImports = (typeof mod === "object" && Array.isArray(mod.imports)) ? mod.imports : [];
  const out = [mod];
  for (const imp of [...imports, ...dynImports]) out.push(...collectModules(imp, seen));
  return out;
}
const controllers = [];
for (const m of collectModules(AppModule)) {
  const target = typeof m === "function" ? m : m.module;
  const ctrls = Reflect.getMetadata("controllers", target) ?? [];
  const dynCtrls = (typeof m === "object" && Array.isArray(m.controllers)) ? m.controllers : [];
  for (const c of [...ctrls, ...dynCtrls]) if (!controllers.includes(c)) controllers.push(c);
}
const scanner = new MetadataScanner();
const joinPath = (...parts) => "/" + parts.map(p => (p ?? "").replace(/^\\/+|\\/+$/g, "")).filter(Boolean).join("/");
const routes = [];
for (const ctrl of controllers) {
  const rawPrefix = Reflect.getMetadata(PATH_METADATA, ctrl);
  const prefix = Array.isArray(rawPrefix) ? rawPrefix[0] : String(rawPrefix ?? "");
  for (const name of scanner.getAllMethodNames(ctrl.prototype)) {
    const fn = ctrl.prototype[name];
    if (typeof fn !== "function") continue;
    const methodNum = Reflect.getMetadata(METHOD_METADATA, fn);
    const subPath = Reflect.getMetadata(PATH_METADATA, fn);
    if (methodNum === undefined || subPath === undefined) continue;
    const isSse = Boolean(Reflect.getMetadata(SSE_METADATA, fn));
    const localPath = joinPath(prefix, String(subPath));
    const prefixExcluded = localPath.replace(/^\\//, "") === WEBHOOK_ENTRY_ROUTE_PATH && methodNum === RequestMethod.POST;
    const publicPath = prefixExcluded ? localPath : joinPath("api/v1", localPath);
    routes.push({
      key: RequestMethod[methodNum] + " " + publicPath,
      controller: ctrl.name,
      handler: name,
      isSse,
      prefixExcluded,
    });
  }
}
routes.sort((a, b) => a.key.localeCompare(b.key) || a.controller.localeCompare(b.controller));
process.stdout.write(JSON.stringify({ controllerCount: controllers.length, routes }));
`;
    const liveRoutePayload = JSON.parse(
        execFileSync("node", ["--import", "tsx", "--input-type=module", "-e", extractor], {
            cwd: REPO_ROOT,
            encoding: "utf8",
            env: { ...process.env, TSX_TSCONFIG_PATH: "apps/api/tsconfig.json" },
            maxBuffer: 10 * 1024 * 1024,
        }),
    ) as {
        controllerCount: number;
        routes: Array<{ key: string; controller: string; handler: string; isSse: boolean; prefixExcluded: boolean }>;
    };
    assertEq("controller count", liveRoutePayload.controllerCount, routesDoc.summary.controllerCount, errors);
    assertEq("route count", liveRoutePayload.routes.length, routesDoc.summary.totalRoutes, errors);
    assertEq(
        "route key list",
        liveRoutePayload.routes.map((r) => `${r.key}|${r.controller}|${r.isSse}|${r.prefixExcluded}`),
        routesDoc.routes.map((r) => `${r.key}|${r.controller}|${r.isSse}|${r.prefixExcluded}`),
        errors,
    );

    // 3. Prisma table ownership & DAG acyclicity
    const prismaDoc = readJson<{
        moduleDag: Record<string, string[]>;
        models: Array<{ model: string; ownerModule: string }>;
    }>("prisma-table-ownership.json");
    const schemaText = fs.readFileSync(path.join(REPO_ROOT, "packages/storage-prisma/prisma/schema.prisma"), "utf8");
    const liveModels = [...schemaText.matchAll(/^model\s+(\w+)\s*\{/gm)].map((m) => m[1]);
    assertEq("prisma models", liveModels, prismaDoc.models.map((m) => m.model), errors);
    const indeg: Record<string, number> = {};
    for (const m of Object.keys(prismaDoc.moduleDag)) indeg[m] = 0;
    for (const [m, deps] of Object.entries(prismaDoc.moduleDag)) {
        for (const d of deps) indeg[m] += d in prismaDoc.moduleDag ? 1 : 999;
    }
    const queue = Object.keys(indeg).filter((m) => indeg[m] === 0);
    let visited = 0;
    while (queue.length > 0) {
        const cur = queue.shift()!;
        visited++;
        for (const [m, deps] of Object.entries(prismaDoc.moduleDag)) {
            if (deps.includes(cur)) {
                indeg[m]--;
                if (indeg[m] === 0) queue.push(m);
            }
        }
    }
    assertEq("module DAG acyclic", visited, Object.keys(prismaDoc.moduleDag).length, errors);

    // 4. Backend production files & $transaction() sites
    const fileMatrix = readJson<{ prodFiles: Array<{ oldPath: string }>; testFiles: string[] }>("backend-file-matrix.json");
    const scopes = [
        "apps/api/src", "apps/worker/src", "packages/application/src", "packages/domain/src",
        "packages/storage-prisma/src", "packages/blob-store/src", "packages/agent-pi-ai/src", "packages/worker-admin/src",
    ];
    const liveBackendProd = scopes
        .flatMap((s) => gitLines(`ls-files ${s}`).filter((f) => !/\.(test|spec)\.[cm]?[tj]sx?$/.test(f)))
        .sort();
    assertEq("backend prod files", liveBackendProd, fileMatrix.prodFiles.map((f) => f.oldPath).sort(), errors);

    const txDoc = readJson<{ summary: { totalTransactionSites: number } }>("backend-transactions-matrix.json");
    let liveTxCount = 0;
    for (const f of gitLines("ls-files packages apps").filter((p) => p.endsWith(".ts") && !/\.(test|spec)\.ts$/.test(p))) {
        const lines = fs.readFileSync(path.join(REPO_ROOT, f), "utf8").split(/\r?\n/);
        for (const l of lines) if (l.includes("$transaction(")) liveTxCount++;
    }
    assertEq("$transaction() call sites", liveTxCount, txDoc.summary.totalTransactionSites, errors);

    // 5. Export surfaces
    const exportDoc = readJson<{ entrySurfaces: Array<{ file: string; exportCount: number }> }>("export-surfaces-and-refs.json");
    const liveSurfaces = gitLines('ls-files "*entry-surface.txt"').sort();
    assertEq("entry-surface files", liveSurfaces, exportDoc.entrySurfaces.map((s) => s.file).sort(), errors);

    // 6. Test discovery baseline (tracked files & 6-layer exact count)
    const testDoc = readJson<{
        summary: { trackedTestFiles: number; uniqueCollectedFiles: number };
        layers: Record<string, { config: string; discoveryCommand: string; fileCount: number; files: string[] }>;
    }>("test-discovery-baseline.json");
    const liveTrackedTests = gitLines("ls-files")
        .filter((f) => /\.(test|spec)\.[cm]?[tj]sx?$/.test(f))
        .sort();
    assertEq("tracked test files", liveTrackedTests.length, testDoc.summary.trackedTestFiles, errors);
    const layerPrefixes: Record<string, string> = { browser: "e2e/browser/", componentLab: "e2e/component-lab/" };
    for (const [layer, cfg] of Object.entries(testDoc.layers)) {
        const out = execSync(cfg.discoveryCommand, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 20 * 1024 * 1024 });
        const found = new Set<string>();
        for (const l of out.split(/\r?\n/)) {
            if (layer === "browser" || layer === "componentLab") {
                const m = l.match(/^\s+(?:\[[^\]]+\]\s+›\s+)?([^\s:]+\.spec\.[tj]sx?):\d+:\d+\s+›/);
                if (m) found.add(layerPrefixes[layer] + m[1].replace(/\\/g, "/"));
            } else {
                const idx = l.indexOf(" > ");
                if (idx > 0) found.add(l.slice(0, idx).trim().replace(/\\/g, "/"));
            }
        }
        assertEq(`test layer ${layer}`, [...found].sort(), cfg.files, errors);
    }

    // 7. Frontend baseline (inline copy, code-baseline, zeroing dirs)
    const feDoc = readJson<{
        inlineCopyBaseline: { keyCount: number; totalHits: number };
        codeBaselineFiles: Array<{ file: string }>;
        zeroingDirectories: Record<string, Array<{ oldPath: string }>>;
    }>("frontend-baseline.json");
    const liveInline = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "apps/web/src/copy/inline-copy-baseline.json"), "utf8"),
    ) as Record<string, number>;
    assertEq("inline copy keys", Object.keys(liveInline).length, feDoc.inlineCopyBaseline.keyCount, errors);
    assertEq("inline copy hits", Object.values(liveInline).reduce((a, b) => a + b, 0), feDoc.inlineCopyBaseline.totalHits, errors);
    const liveCodeBaseline = JSON.parse(
        fs.readFileSync(path.join(REPO_ROOT, "docs/doc-governance/code-baseline.json"), "utf8"),
    ) as { files: Record<string, number> };
    assertEq("code-baseline keys", Object.keys(liveCodeBaseline.files).sort(), feDoc.codeBaselineFiles.map((c) => c.file).sort(), errors);
    for (const [dir, entries] of Object.entries(feDoc.zeroingDirectories)) {
        assertEq(`zeroing dir ${dir}`, gitLines(`ls-files "${dir.replace(/\/$/, "")}"`).sort(), entries.map((e) => e.oldPath).sort(), errors);
    }

    // 8. Docs migration baseline (moving docs & ADR-0034 10 source links)
    const docsDoc = readJson<{
        summary: { movingDocsCount: number; adr0034SourceLinksCount: number };
        movingDocsManifest: Array<{ oldPath: string }>;
    }>("docs-migration-baseline.json");
    const liveMoving = gitLines("ls-files PROJECT-STATUS.md PROJECT-STATUS/ CONTEXT.md docs/Phase-2-UNDO.md docs/Phase-2-UNDO/ docs/aegis/ docs/superpowers/").sort();
    assertEq("moving docs", liveMoving, docsDoc.movingDocsManifest.map((d) => d.oldPath).sort(), errors);
    const adr34 = fs.readFileSync(path.join(REPO_ROOT, "docs/adr/0034-artifact-revision-v1.md"), "utf8");
    const adr34SrcLinks = [...adr34.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)]
        .map((m) => m[2])
        .filter((t) => t.startsWith("../../packages/") || t.startsWith("../../apps/"));
    assertEq("ADR-0034 source links", adr34SrcLinks.length, docsDoc.summary.adr0034SourceLinksCount, errors);

    if (errors.length > 0) {
        console.error(`Phase 0 baseline verification FAILED (${errors.length} error(s)):`);
        for (const e of errors) console.error("  " + e);
        process.exit(1);
    }
    console.log(JSON.stringify({
        status: "PASS",
        checked: {
            rootTrackedEntries: liveTrackedRoot.length,
            controllers: liveRoutePayload.controllerCount,
            routes: liveRoutePayload.routes.length,
            prismaModels: liveModels.length,
            moduleDagNodes: Object.keys(prismaDoc.moduleDag).length,
            backendProdFiles: liveBackendProd.length,
            transactionSites: liveTxCount,
            entrySurfaces: liveSurfaces.length,
            trackedTestFiles: liveTrackedTests.length,
            inlineCopyKeys: Object.keys(liveInline).length,
            movingDocs: liveMoving.length,
            adr0034SourceLinks: adr34SrcLinks.length,
        },
    }, null, 2));
}

main();
