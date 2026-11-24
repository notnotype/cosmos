import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";

/**
 * 前端 MVVM 边界检查（阶段 2 门禁）。
 *
 * ESLint 只能表达「某个目录整体不许引某个模块」这类粗规则；这里补它表达不了的三类：
 * 1. 跨域深引用：`features/<A>` 不得直接引用 `features/<B>/(view|viewmodel|model)/…`，
 *    域间只走对方的 `index.ts` 公开面（同域深引用是正常的层内组织）。
 * 2. 页文件行数：`app/**\/page.tsx` 只做路由选择与参数转交，`≤ 40` 行。
 * 3. 清零目录：`app/home/`、`app/(shell)/home/`、`src/lib/` 必须已不存在。
 *
 * 另外复核一次 View 不得直连 HTTP 客户端单例（与 ESLint 同口径，便于一眼看到位置）。
 */
const WEB_ROOT = resolve(import.meta.dirname, "../../apps/web");
const SRC = join(WEB_ROOT, "src");
const PAGE_LINE_LIMIT = 40;
const FORBIDDEN_DIRS = [
    join(SRC, "app", "home"),
    join(SRC, "app", "(shell)", "home"),
    join(SRC, "lib"),
];

function walk(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (/\.tsx?$/u.test(entry.name)) out.push(full);
    }
    return out;
}

function toPosix(path: string): string {
    return path.split(sep).join("/");
}

/** `features/<name>/…` 里的域名为 undefined 表示该文件不在任何域内。 */
function featureOf(path: string): string | undefined {
    const match = /\/features\/([^/]+)\//u.exec(toPosix(path));
    return match?.[1];
}

const failures: string[] = [];

for (const dir of FORBIDDEN_DIRS) {
    if (existsSync(dir)) failures.push(`已清零目录仍然存在：${toPosix(relative(WEB_ROOT, dir))}/`);
}

for (const file of walk(join(SRC, "app")).filter((path) => path.endsWith(`${sep}page.tsx`))) {
    const lines = readFileSync(file, "utf8").split(/\r?\n/u).length;
    if (lines > PAGE_LINE_LIMIT) {
        failures.push(`页文件超过 ${PAGE_LINE_LIMIT} 行（${lines}）：${toPosix(relative(WEB_ROOT, file))}`);
    }
}

for (const file of walk(SRC)) {
    const rel = toPosix(relative(WEB_ROOT, file));
    const owner = featureOf(file);
    const text = readFileSync(file, "utf8");
    const specifiers = [...text.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/gu)].map((match) => match[1]);

    for (const spec of specifiers) {
        const cross = /^@\/features\/([^/]+)\/(?:view|viewmodel|model)\//u.exec(spec);
        // `view/pages/` 是路由组合根：它要同时装配多个域。经各域 index.ts 取用会把同域
        // 其它 view 模块一并拉进该路由 chunk（实测首屏 2 KB+），所以页文件直接取具体模块。
        const isCompositionRoot = /\/view\/pages\//u.test(rel);
        if (cross && owner !== undefined && cross[1] !== owner && !isCompositionRoot) {
            failures.push(`跨域深引用必须走对方 index.ts：${rel} -> ${spec}`);
        }
        const isPresentationView = /\/view\//u.test(rel) && !/\/view\/pages\//u.test(rel);
        if (isPresentationView && /^import\s+(?:type\s+)?\{[^}]*\bclient\b[^}]*\}\s+from\s+"@\/shared\/model\/client"/mu.test(text)) {
            failures.push(`View 不得引用 HTTP 客户端单例：${rel}`);
        }
    }
}

if (failures.length > 0) {
    console.error(`前端 MVVM 边界检查失败（${failures.length} 项）：`);
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
}

console.log(JSON.stringify({
    status: "PASS",
    pageLineLimit: PAGE_LINE_LIMIT,
    forbiddenDirs: FORBIDDEN_DIRS.map((dir) => toPosix(relative(WEB_ROOT, dir))),
}, null, 2));
