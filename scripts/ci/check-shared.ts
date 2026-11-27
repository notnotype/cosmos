import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../..");

const FORBIDDEN_GENERIC_DIRS = ["utils", "lib", "helpers"] as const;

function parseArgs(argv: readonly string[]): { srcRoot: string } {
    let srcRoot = resolve(repoRoot, "apps/backend/src");
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === "--root" && argv[i + 1]) {
            srcRoot = resolve(process.cwd(), argv[i + 1]!);
            i += 1;
        }
    }
    return { srcRoot };
}

function walkTs(dir: string): string[] {
    const out: string[] = [];
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = resolve(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkTs(full));
        else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) out.push(full);
    }
    return out.sort();
}

function extractExportedSymbols(source: string): string[] {
    const names = new Set<string>();
    const declRe = /(?:^|\n)export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+(\w+)/g;
    for (const match of source.matchAll(declRe)) {
        if (match[1]) names.add(match[1]);
    }
    const listRe = /(?:^|\n)export\s+(?:type\s+)?\{([^}]+)\}/g;
    for (const match of source.matchAll(listRe)) {
        for (const raw of match[1]!.split(",")) {
            const parts = raw.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
            const exported = (parts[1] ?? parts[0] ?? "").trim();
            if (exported) names.add(exported);
        }
    }
    return [...names];
}

function extractNamedImports(source: string): { spec: string; names: string[]; isNamespace: boolean }[] {
    const results: { spec: string; names: string[]; isNamespace: boolean }[] = [];
    const re = /(?:^|\n)\s*import\s+(?:type\s+)?(\*\s+as\s+\w+|\{[^}]+\})\s+from\s+["']([^"']+)["']/g;
    for (const match of source.matchAll(re)) {
        const clause = match[1]!.trim();
        const spec = match[2]!;
        if (clause.startsWith("*")) {
            results.push({ spec, names: [], isNamespace: true });
        } else {
            const names = clause
                .slice(1, -1)
                .split(",")
                .map((s) => s.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!.trim())
                .filter(Boolean);
            results.push({ spec, names, isNamespace: false });
        }
    }
    return results;
}

function main(): void {
    const { srcRoot } = parseArgs(process.argv.slice(2));
    if (!existsSync(srcRoot)) {
        console.error(`[check-shared] Source root not found: ${srcRoot}`);
        process.exit(1);
    }

    const violations: string[] = [];

    // 1. Forbid generic utils/lib/helpers directories under srcRoot or srcRoot/shared
    for (const base of [srcRoot, resolve(srcRoot, "shared")]) {
        for (const forbidden of FORBIDDEN_GENERIC_DIRS) {
            const dir = resolve(base, forbidden);
            if (existsSync(dir)) {
                violations.push(
                    `[forbidden-dir] Generic directory "${relative(srcRoot, dir).replaceAll("\\", "/")}/" is prohibited (D8).`,
                );
            }
        }
    }

    const primitivesDir = resolve(srcRoot, "shared/primitives");
    const primitiveFiles = walkTs(primitivesDir).filter(
        (f) => relative(primitivesDir, f).replaceAll("\\", "/") !== "index.ts",
    );

    // 2. Check shared/primitives files have no upward/framework/prisma dependencies
    const symbolsByPrimitiveFile = new Map<string, Set<string>>();
    for (const file of primitiveFiles) {
        const rel = relative(srcRoot, file).replaceAll("\\", "/");
        const source = readFileSync(file, "utf8");
        const symbols = new Set(extractExportedSymbols(source));
        symbolsByPrimitiveFile.set(rel, symbols);

        const rawSpecRe = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
        for (const match of source.matchAll(rawSpecRe)) {
            const spec = match[1]!;
            if (spec === "@prisma/client" || spec.startsWith("@nestjs/")) {
                violations.push(`[primitive-framework-leak] ${rel} imports framework/ORM package "${spec}"`);
            }
            if (spec.startsWith(".")) {
                const targetRel = relative(srcRoot, resolve(dirname(file), spec)).replaceAll("\\", "/");
                if (
                    targetRel.startsWith("modules/")
                    || targetRel.startsWith("worker/")
                    || targetRel.startsWith("composition/")
                    || targetRel.startsWith("entries/")
                ) {
                    violations.push(`[primitive-upward-import] ${rel} imports "${targetRel}"`);
                }
            }
        }
    }

    // 3. Count distinct business module consumers for EVERY file in shared/primitives/
    const consumersByPrimitiveFile = new Map<string, Set<string>>();
    for (const rel of symbolsByPrimitiveFile.keys()) {
        consumersByPrimitiveFile.set(rel, new Set());
    }

    const modulesDir = resolve(srcRoot, "modules");
    const moduleFiles = walkTs(modulesDir);
    for (const file of moduleFiles) {
        const rel = relative(srcRoot, file).replaceAll("\\", "/");
        const modMatch = /^modules\/([^/]+)\//.exec(rel);
        if (!modMatch) continue;
        const modName = modMatch[1]!;
        const source = readFileSync(file, "utf8");
        for (const imp of extractNamedImports(source)) {
            if (!imp.spec.startsWith(".")) continue;
            const targetAbs = resolve(dirname(file), imp.spec).replace(/\.js$/, ".ts");
            const targetRel = relative(srcRoot, targetAbs).replaceAll("\\", "/");

            if (targetRel === "shared/primitives/index.ts") {
                if (imp.isNamespace) {
                    for (const pRel of symbolsByPrimitiveFile.keys()) {
                        consumersByPrimitiveFile.get(pRel)!.add(modName);
                    }
                } else {
                    for (const sym of imp.names) {
                        for (const [pRel, pSyms] of symbolsByPrimitiveFile.entries()) {
                            if (pSyms.has(sym)) {
                                consumersByPrimitiveFile.get(pRel)!.add(modName);
                            }
                        }
                    }
                }
            } else if (consumersByPrimitiveFile.has(targetRel)) {
                consumersByPrimitiveFile.get(targetRel)!.add(modName);
            }
        }
    }

    for (const [pRel, consumers] of consumersByPrimitiveFile.entries()) {
        if (consumers.size < 2) {
            violations.push(
                `[insufficient-consumers] ${pRel} has only ${consumers.size} business module consumer(s) ([${[...consumers].join(", ")}]); shared/primitives requires >= 2 distinct business modules.`,
            );
        }
    }

    if (violations.length > 0) {
        console.error(`[check-shared] FAIL (${violations.length} violation(s)):`);
        for (const v of violations) console.error(`- ${v}`);
        process.exit(1);
    }

    console.log(
        `[check-shared] PASS: ${primitiveFiles.length} shared/primitives files all have >= 2 distinct business module consumers; 0 forbidden dirs.`,
    );
}

main();
