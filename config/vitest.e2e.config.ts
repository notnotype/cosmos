import { defineConfig } from "vitest/config";
import { resolve } from "node:path";

const rootDirectory = resolve(import.meta.dirname, "..");

export default defineConfig({
    root: rootDirectory,
    resolve: {
        alias: {
            "@cosmos/backend": resolve(rootDirectory, "apps/backend/src/composition/index.ts"),
            "@cosmos/api-views": resolve(rootDirectory, "packages/api-views/src/index.ts"),
            "@cosmos/plugin-sdk": resolve(rootDirectory, "packages/plugin-sdk/src/index.ts"),
            "@cosmos/logging": resolve(rootDirectory, "packages/logging/src/index.ts"),
            "@cosmos/plugin-rss": resolve(rootDirectory, "plugins/rss/src/index.ts"),
            "@cosmos/plugin-collectors": resolve(rootDirectory, "plugins/collectors/src/index.ts"),
        },
    },
    test: {
        include: ["apps/backend/test/e2e/**/*.e2e.test.ts"],
        exclude: ["e2e/browser/**"],
        fileParallelism: false,
        testTimeout: 60_000,
        hookTimeout: 120_000,
        passWithNoTests: false,
    },
});
