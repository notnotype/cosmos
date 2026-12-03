import "reflect-metadata";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { RequestMethod } from "@nestjs/common";
// Nest 未在类型层暴露 constants 子路径，运行时可用；键名与 @nestjs/common 11 实测一致。
// @ts-expect-error 该子路径无类型声明
import { METHOD_METADATA, MODULE_METADATA, PATH_METADATA, SSE_METADATA } from "@nestjs/common/constants";
import { MetadataScanner } from "@nestjs/core";
import { describe, expect, it } from "vitest";
import { AppModule } from "../../src/app.module.js";
import { WEBHOOK_ENTRY_ROUTE_PATH } from "../../src/modules/sources/index.js";

/**
 * 全 API 160 条路由零差异守卫（阶段 3b-2 升级版）。
 *
 * 从 `AppModule` 递归遍历静态与动态模块注册表收集全部生产控制器，通过 Nest `MetadataScanner`
 * 枚举路由元数据并按与 `entries/api.ts` 相同的 `/api/v1` 前缀及 Hook 排除规则生成公开路由，
 * 与阶段 0 冻结基线 `.agents/tasks/44-repo-layout-restructure/baselines/routes-snapshot.json`
 * 做零差异比对，不再绑定 `AppController` 类名或 handler 名。
 */
const PHASE0_ROUTES_SNAPSHOT = resolve(
    import.meta.dirname,
    "../../../../.agents/tasks/44-repo-layout-restructure/baselines/routes-snapshot.json",
);

const POST_TASK44_ADDED_ROUTES = [
    "GET /api/v1/deep-reads",
    "POST /api/v1/stories/:storyId/deep-reads/generations/:runId/cancellations",
    "GET /api/v1/story-agent-candidates",
    "POST /api/v1/stories/:storyId/agent-generations/:runId/cancellations",
    "GET /api/v1/workspaces",
    "POST /api/v1/workspaces",
    "GET /api/v1/workspaces/:workspaceId",
    "PATCH /api/v1/workspaces/:workspaceId",
    "POST /api/v1/workspaces/:workspaceId/removals",
    "PUT /api/v1/workspaces/:workspaceId/bindings",
    "PUT /api/v1/workspaces/:workspaceId/interaction-state",
    "POST /api/v1/workspaces/:workspaceId/generations",
    "GET /api/v1/workspaces/:workspaceId/generations/:runId",
    "POST /api/v1/workspaces/:workspaceId/generations/:runId/cancellations",
    "GET /api/v1/workspaces/:workspaceId/revisions/:revision",
    "GET /api/v1/read-states",
    "POST /api/v1/read-states",
    "POST /api/v1/read-states/removals",
    "POST /api/v1/read-states/batch",
] as const;

const POST_TASK44_REMOVED_ROUTES = [
    "GET /api/v1/config/default-model",
    "PUT /api/v1/config/default-model",
] as const;

interface CollectedRoute {
    controller: string;
    verb: string;
    publicPath: string;
    isSse: boolean;
    prefixExcluded: boolean;
}

interface BaselineRoute {
    key: string;
    isSse: boolean;
    prefixExcluded: boolean;
    explicitBodyParser: string | null;
}

interface BaselineSnapshot {
    summary: {
        totalRoutes: number;
        sseCount: number;
        prefixExcludedCount: number;
        explicitBodyParserCount: number;
    };
    routes: BaselineRoute[];
}

function collectControllers(
    mod: unknown,
    seen = new Set<unknown>(),
    out = new Set<new (...args: never[]) => unknown>(),
): Set<new (...args: never[]) => unknown> {
    const token = mod && typeof mod === "object" && "module" in mod
        ? (mod as { module: unknown }).module
        : mod;
    if (!token || seen.has(token)) return out;
    seen.add(token);

    const metaControllers = (Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, token as object) ?? []) as Array<new (...args: never[]) => unknown>;
    const dynControllers = mod && typeof mod === "object" && "controllers" in mod && Array.isArray((mod as { controllers: unknown }).controllers)
        ? ((mod as { controllers: Array<new (...args: never[]) => unknown> }).controllers)
        : [];
    for (const controller of [...metaControllers, ...dynControllers]) {
        out.add(controller);
    }

    const metaImports = (Reflect.getMetadata(MODULE_METADATA.IMPORTS, token as object) ?? []) as unknown[];
    const dynImports = mod && typeof mod === "object" && "imports" in mod && Array.isArray((mod as { imports: unknown }).imports)
        ? ((mod as { imports: unknown[] }).imports)
        : [];
    for (const imported of [...metaImports, ...dynImports]) {
        collectControllers(imported, seen, out);
    }
    return out;
}

function collectAppModuleRoutes(): { controllers: string[]; routes: CollectedRoute[] } {
    const scanner = new MetadataScanner();
    const controllers = [...collectControllers(AppModule)];
    const routes: CollectedRoute[] = [];

    for (const controller of controllers) {
        const prefix = String(Reflect.getMetadata(PATH_METADATA, controller) ?? "").replace(/^\/+|\/+$/g, "");
        const prototype = controller.prototype as Record<string, unknown>;
        for (const name of scanner.getAllMethodNames(prototype)) {
            const handler = prototype[name];
            if (typeof handler !== "function") continue;
            const method = Reflect.getMetadata(METHOD_METADATA, handler) as number | undefined;
            const rawPath = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
            if (method === undefined || rawPath === undefined) continue;
            const isSse = Boolean(Reflect.getMetadata(SSE_METADATA, handler));
            const verb = isSse ? "GET" : RequestMethod[method];
            const localPath = [prefix, String(rawPath).replace(/^\/+|\/+$/g, "")].filter(Boolean).join("/");
            const prefixExcluded = verb === "POST" && localPath === WEBHOOK_ENTRY_ROUTE_PATH;
            const publicPath = prefixExcluded ? `/${localPath}` : `/api/v1/${localPath}`;
            routes.push({
                controller: controller.name,
                verb,
                publicPath,
                isSse,
                prefixExcluded,
            });
        }
    }

    return {
        controllers: controllers.map((c) => c.name).sort(),
        routes,
    };
}

describe("AppModule full API route table (160 routes zero-diff guard)", () => {
    const baseline = JSON.parse(readFileSync(PHASE0_ROUTES_SNAPSHOT, "utf8")) as BaselineSnapshot;
    const { controllers, routes } = collectAppModuleRoutes();
    const actualKeys = routes.map((route) => `${route.verb} ${route.publicPath}`);
    const removedSet = new Set<string>(POST_TASK44_REMOVED_ROUTES);
    const expectedKeys = baseline.routes.map((route) => route.key).filter((key) => !removedSet.has(key));

    it("retains the frozen Phase 0 160-route baseline and matches explicit post-Task-44 additions/removals with zero diff", () => {
        const actualSet = new Set(actualKeys);
        for (const key of POST_TASK44_REMOVED_ROUTES) {
            expect(actualSet.has(key)).toBe(false);
        }
        for (const key of expectedKeys) {
            expect(actualSet.has(key)).toBe(true);
        }
        const combinedExpected = [...expectedKeys, ...POST_TASK44_ADDED_ROUTES];
        expect(actualKeys).toHaveLength(
            baseline.summary.totalRoutes - POST_TASK44_REMOVED_ROUTES.length + POST_TASK44_ADDED_ROUTES.length,
        );
        expect([...actualKeys].sort()).toEqual([...combinedExpected].sort());
    });

    it("has no duplicate method+path registrations across all module controllers", () => {
        expect(new Set(actualKeys).size).toBe(actualKeys.length);
    });

    it("no longer registers transitional AppController and composes modular controllers", () => {
        expect(controllers).not.toContain("AppController");
        expect(controllers.length).toBe(19);
    });

    it("preserves the single SSE route and single global-prefix exclusion", () => {
        const sseKeys = routes.filter((route) => route.isSse).map((route) => `${route.verb} ${route.publicPath}`);
        const excludedKeys = routes.filter((route) => route.prefixExcluded).map((route) => `${route.verb} ${route.publicPath}`);
        expect(sseKeys).toEqual(["GET /api/v1/events"]);
        expect(excludedKeys).toEqual(["POST /hooks/collection-plans/:token"]);
    });

    it("retains every explicit body parser route from the Phase 0 baseline", () => {
        const explicitBaselineKeys = baseline.routes
            .filter((route) => route.explicitBodyParser !== null)
            .map((route) => route.key)
            .sort();
        expect(explicitBaselineKeys).toHaveLength(baseline.summary.explicitBodyParserCount);
        const actualSet = new Set(actualKeys);
        for (const key of explicitBaselineKeys) {
            expect(actualSet.has(key)).toBe(true);
        }
    });
});
