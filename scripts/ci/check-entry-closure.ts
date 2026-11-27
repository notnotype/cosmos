import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import madge from "madge";

const repoRoot = resolve(import.meta.dirname, "../..");

function parseArgs(argv: readonly string[]): { entry: string; tsConfig: string } {
    let entry = resolve(repoRoot, "apps/backend/src/entries/api.ts");
    let tsConfig = resolve(repoRoot, "apps/backend/tsconfig.json");
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--entry" && argv[i + 1]) {
            entry = resolve(process.cwd(), argv[i + 1]!);
            i += 1;
        } else if (argv[i] === "--tsconfig" && argv[i + 1]) {
            tsConfig = resolve(process.cwd(), argv[i + 1]!);
            i += 1;
        }
    }
    return { entry, tsConfig };
}

const FORBIDDEN_PATH_PATTERNS: readonly { name: string; test: (relPath: string) => boolean }[] = [
    { name: "worker directory", test: (p) => /(^|\/)worker(\/|$)/.test(p) },
    { name: "worker composition", test: (p) => /(^|\/)composition\/worker(\.ts|\.js)?$/.test(p) },
    { name: "worker entry", test: (p) => /(^|\/)entries\/worker(\.ts|\.js)?$/.test(p) },
    { name: "plugins directory", test: (p) => /(^|\/)plugins\//.test(p) },
];

const FORBIDDEN_PACKAGE_SPECIFIERS = [
    "@cosmos/plugin-collectors",
    "@cosmos/plugin-rss",
] as const;

function extractStaticSpecifiers(source: string): string[] {
    const specs: string[] = [];
    const importExportRe = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
    for (const match of source.matchAll(importExportRe)) {
        if (match[1]) specs.push(match[1]);
    }
    const dynamicRe = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
    for (const match of source.matchAll(dynamicRe)) {
        if (match[1]) specs.push(match[1]);
    }
    return specs;
}

function findChain(
    graph: Record<string, string[]>,
    start: string,
    target: string,
): string[] {
    const queue: string[][] = [[start]];
    const visited = new Set<string>([start]);
    while (queue.length > 0) {
        const path = queue.shift()!;
        const current = path[path.length - 1]!;
        if (current === target) return path;
        for (const next of graph[current] ?? []) {
            if (!visited.has(next)) {
                visited.add(next);
                queue.push([...path, next]);
            }
        }
    }
    return [start, "...", target];
}

async function main(): Promise<void> {
    const { entry, tsConfig } = parseArgs(process.argv.slice(2));
    if (!existsSync(entry)) {
        console.error(`[check-entry-closure] Entry file not found: ${entry}`);
        process.exit(1);
    }

    const baseDir = resolve(dirname(tsConfig), "src");
    const result = await madge(entry, {
        tsConfig,
        fileExtensions: ["ts", "tsx", "js", "mjs"],
        includeNpm: false,
        baseDir,
    });

    const graph = result.obj();
    const entryKey = relative(baseDir, entry).replaceAll("\\", "/");
    const visitedNodes = Object.keys(graph);

    const violations: string[] = [];

    // 1. Check madge-resolved nodes against forbidden worker/plugins paths
    for (const node of visitedNodes) {
        const norm = node.replaceAll("\\", "/");
        for (const rule of FORBIDDEN_PATH_PATTERNS) {
            if (rule.test(norm)) {
                const chain = findChain(graph, entryKey, node);
                violations.push(
                    `Forbidden ${rule.name} reached from API entry:\n  ${chain.join(" -> ")}`,
                );
            }
        }
    }

    // 2. Check every reachable file's raw specifiers for forbidden plugin workspace packages
    //    and unresolved relative runtime imports.
    for (const node of visitedNodes) {
        const absFile = resolve(baseDir, node);
        if (!existsSync(absFile)) continue;
        const source = readFileSync(absFile, "utf8");
        const specs = extractStaticSpecifiers(source);
        for (const spec of specs) {
            for (const pkg of FORBIDDEN_PACKAGE_SPECIFIERS) {
                if (spec === pkg || spec.startsWith(`${pkg}/`)) {
                    const chain = findChain(graph, entryKey, node);
                    violations.push(
                        `Forbidden plugin package "${spec}" imported inside API closure:\n  ${[...chain, spec].join(" -> ")}`,
                    );
                }
            }
            if (spec.startsWith(".")) {
                const rawTarget = resolve(dirname(absFile), spec);
                const candidates = [
                    rawTarget,
                    rawTarget.replace(/\.js$/, ".ts"),
                    rawTarget.replace(/\.js$/, ".tsx"),
                    `${rawTarget}.ts`,
                    resolve(rawTarget, "index.ts"),
                ];
                if (!candidates.some((c) => existsSync(c))) {
                    const chain = findChain(graph, entryKey, node);
                    violations.push(
                        `Unresolved relative import "${spec}" in API closure:\n  ${[...chain, spec].join(" -> ")}`,
                    );
                }
            }
        }
    }

    if (violations.length > 0) {
        console.error(`[check-entry-closure] FAIL (${violations.length} violation(s)):`);
        for (const v of violations) {
            console.error(`- ${v}`);
        }
        process.exit(1);
    }

    console.log(
        `[check-entry-closure] PASS: ${visitedNodes.length} files reachable from ${relative(repoRoot, entry).replaceAll("\\", "/")}; 0 worker/plugin hits, 0 unresolved relative imports.`,
    );
}

void main().catch((error: unknown) => {
    console.error("[check-entry-closure] ERROR:", error instanceof Error ? error.stack ?? error.message : String(error));
    process.exit(1);
});
