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
            "@cosmos/contracts": resolve(rootDirectory, "packages/contracts/src/index.ts"),
            "@cosmos/logging": resolve(rootDirectory, "packages/logging/src/index.ts"),
            "@cosmos/domain": resolve(rootDirectory, "packages/domain/src/index.ts"),
            "@cosmos/application": resolve(rootDirectory, "packages/application/src/index.ts"),
            "@cosmos/blob-store": resolve(rootDirectory, "packages/blob-store/src/index.ts"),
            "@cosmos/storage-prisma": resolve(rootDirectory, "packages/storage-prisma/src/index.ts"),
            "@cosmos/plugin-rss": resolve(rootDirectory, "plugins/rss/src/index.ts"),
            "@cosmos/plugin-collectors": resolve(rootDirectory, "plugins/collectors/src/index.ts"),
            "@cosmos/transport-http": resolve(rootDirectory, "packages/transport-http/src/index.ts"),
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
