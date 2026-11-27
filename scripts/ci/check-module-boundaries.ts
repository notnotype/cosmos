import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../..");

/**
 * 阶段 0 冻结并经维护者书面确认的 12 模块严格无环 DAG。
 * 任一模块只能依赖表内列出的下游模块，且必须经对方公开入口 `modules/<mod>/index.js`。
 */
const ALLOWED_MODULE_DAG: Record<string, readonly string[]> = {
    catalog: [],
    provider: [],
    workflow: [],
    system: ["provider"],
    sources: ["catalog", "workflow"],
    agent: ["provider", "system", "workflow"],
    entities: ["workflow"],
    organize: ["workflow"],
    content: ["sources", "workflow"],
    board: ["organize", "workflow"],
    topics: ["board", "workflow"],
    story: ["content", "topics", "entities", "organize", "board", "agent", "workflow"],
};

/**
 * 3b-1 唯一允许的过渡例外（主册 D27，3b-2 拆除）：
 * `app.controller.ts` 与 `app.controller/*.ts` 暂留根部并通过 `composition/app-controller-deps.ts` 访问用例。
 */
function isTransitionalAppController(relFromSrc: string): boolean {
    return relFromSrc === "app.controller.ts" || relFromSrc.startsWith("app.controller/");
}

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

function extractImports(source: string): string[] {
    const specs: string[] = [];
    const re = /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']/g;
    for (const match of source.matchAll(re)) {
        if (match[1]) specs.push(match[1]);
    }
    return specs;
}

function resolveTarget(fromFile: string, spec: string): string | null {
    if (!spec.startsWith(".")) return null;
    const raw = resolve(dirname(fromFile), spec);
    const candidates = [
        raw,
        raw.replace(/\.js$/, ".ts"),
        `${raw}.ts`,
        resolve(raw, "index.ts"),
    ];
    for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate;
    }
    return raw.replace(/\.js$/, ".ts");
}

function moduleOf(relFromSrc: string): string | null {
    const match = /^modules\/([^/]+)\//.exec(relFromSrc);
    return match ? match[1]! : null;
}

function isControllerFile(relFromSrc: string): boolean {
    return /\/controller\/.*\.ts$/.test(relFromSrc) || /\.controller\.ts$/.test(relFromSrc);
}

function detectCycles(adj: Map<string, Set<string>>): string[][] {
    const state = new Map<string, number>(); // 0=unvisited, 1=visiting, 2=done
    const stack: string[] = [];
    const cycles: string[][] = [];

    function dfs(node: string): void {
        state.set(node, 1);
        stack.push(node);
        for (const next of adj.get(node) ?? []) {
            const nextState = state.get(next) ?? 0;
            if (nextState === 1) {
                const startIdx = stack.indexOf(next);
                cycles.push([...stack.slice(startIdx), next]);
            } else if (nextState === 0) {
                dfs(next);
            }
        }
        stack.pop();
        state.set(node, 2);
    }

    for (const node of [...adj.keys()].sort()) {
        if ((state.get(node) ?? 0) === 0) dfs(node);
    }
    return cycles;
}

function main(): void {
    const { srcRoot } = parseArgs(process.argv.slice(2));
    if (!existsSync(srcRoot)) {
        console.error(`[check-module-boundaries] Source root not found: ${srcRoot}`);
        process.exit(1);
    }

    const files = walkTs(srcRoot);
    const violations: string[] = [];
    const moduleEdges = new Map<string, Set<string>>();
    const fileEdges = new Map<string, Set<string>>();

    for (const file of files) {
        const rel = relative(srcRoot, file).replaceAll("\\", "/");
        const fromMod = moduleOf(rel);
        const source = readFileSync(file, "utf8");
        const specs = extractImports(source);

        if (!fileEdges.has(rel)) fileEdges.set(rel, new Set());
        if (fromMod && !moduleEdges.has(fromMod)) moduleEdges.set(fromMod, new Set());

        for (const spec of specs) {
            const targetAbs = resolveTarget(file, spec);
            if (!targetAbs) continue;
            const targetRel = relative(srcRoot, targetAbs).replaceAll("\\", "/");
            if (targetRel.startsWith("..")) continue;

            fileEdges.get(rel)!.add(targetRel);
            const toMod = moduleOf(targetRel);

            // Rule 1: Cross-module deep import ban + approved DAG enforcement
            if (fromMod && toMod && fromMod !== toMod) {
                moduleEdges.get(fromMod)!.add(toMod);
                const expectedBarrel = `modules/${toMod}/index.ts`;
                if (targetRel !== expectedBarrel) {
                    violations.push(
                        `[deep-import] ${rel} imports internal file ${targetRel} (must import modules/${toMod}/index.js)`,
                    );
                }
                const allowed = ALLOWED_MODULE_DAG[fromMod];
                if (allowed && !allowed.includes(toMod)) {
                    violations.push(
                        `[dag-violation] Module "${fromMod}" (${rel}) must not depend on "${toMod}" (allowed: [${allowed.join(", ")}])`,
                    );
                }
            }

            // Rule 2: Outside composition/, no deep imports into modules/<mod>/* (except index.ts)
            if (!fromMod && toMod && !rel.startsWith("composition/") && !isTransitionalAppController(rel)) {
                const expectedBarrel = `modules/${toMod}/index.ts`;
                if (targetRel !== expectedBarrel) {
                    violations.push(
                        `[deep-import] ${rel} imports internal module file ${targetRel} (must import modules/${toMod}/index.js)`,
                    );
                }
            }

            // Rule 3: Controller must NEVER import adapters/ directly
            if (isControllerFile(rel) && /(^|\/)adapters\//.test(targetRel)) {
                violations.push(
                    `[controller-to-adapter] Controller ${rel} directly imports adapter ${targetRel}`,
                );
            }

            // Rule 4: Transitional AppController may never import adapters/ or worker/
            if (isTransitionalAppController(rel)) {
                if (/(^|\/)adapters\//.test(targetRel) || targetRel.startsWith("worker/")) {
                    violations.push(
                        `[transitional-boundary] ${rel} directly imports forbidden target ${targetRel}`,
                    );
                }
            }

            // Rule 5: Modules must never import composition/, entries/, or worker/
            if (fromMod && (targetRel.startsWith("composition/") || targetRel.startsWith("entries/") || targetRel.startsWith("worker/"))) {
                violations.push(
                    `[upward-import] Module "${fromMod}" (${rel}) imports ${targetRel}`,
                );
            }
        }
    }

    // Rule 6: Detect module-level cycles
    const modCycles = detectCycles(moduleEdges);
    for (const cycle of modCycles) {
        violations.push(`[module-cycle] Circular module dependency: ${cycle.join(" -> ")}`);
    }

    // Rule 7: Detect file-level cycles inside modules/
    const moduleFileEdges = new Map<string, Set<string>>();
    for (const [k, set] of fileEdges.entries()) {
        if (!k.startsWith("modules/")) continue;
        moduleFileEdges.set(k, new Set([...set].filter((t) => t.startsWith("modules/"))));
    }
    const fileCycles = detectCycles(moduleFileEdges);
    for (const cycle of fileCycles) {
        violations.push(`[file-cycle] Circular file dependency: ${cycle.join(" -> ")}`);
    }

    if (violations.length > 0) {
        console.error(`[check-module-boundaries] FAIL (${violations.length} violation(s)):`);
        for (const v of violations) console.error(`- ${v}`);
        process.exit(1);
    }

    console.log(
        `[check-module-boundaries] PASS: checked ${files.length} files across ${moduleEdges.size} modules; 0 deep imports, 0 controller->adapter violations, 0 cycles.`,
    );
}

main();
