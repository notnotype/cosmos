import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import * as entry from "../src/index.js";

/**
 * 包入口契约：冻结 `@cosmos/api-views` 的公共导出面。
 *
 * 本包取代 `@cosmos/contracts`（HTTP 视图/命令 schema）与 `@cosmos/transport-http`
 * （`HttpCosmosClient`/`CosmosTransportError`）。`entry-surface.txt` 由
 * `bun run scripts/entry-export-surface.ts` 生成，是允许导出的唯一真相源；
 * 增删导出必须显式重新生成并在评审中说明。
 *
 * 只断言运行时值导出；类型导出由快照的 `type` 行与脚本 diff 看守。
 */
function snapshotValueExports(): string[] {
    const surface = readFileSync(new URL("../entry-surface.txt", import.meta.url), "utf8");
    return surface
        .split("\n")
        .filter((line) => line.startsWith("value\t"))
        .map((line) => line.slice("value\t".length))
        .sort();
}

describe("api-views package entry contract", () => {
    it("运行时值导出与冻结的导出面一致", () => {
        expect(Object.keys(entry).sort()).toEqual(snapshotValueExports());
    });
});
