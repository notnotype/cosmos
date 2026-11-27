/**
 * `@cosmos/backend` 内部公开入口（供验收脚本、E2E 与集成测试引用）：
 * 仅导出 Core 装配、共享存储与业务模块，严禁导出 `worker/` 或插件，防止误入 API 闭包。
 */
export { createBackendCore, type BackendCore, type BackendCoreOptions } from "./core.js";
export { PrismaCosmosRepository } from "./prisma-cosmos-repository.js";
export type { CosmosRepository } from "./repository-port.js";
export { IngestPersistenceOrchestrator } from "./ingest-orchestration.js";
export * from "../shared/primitives/index.js";
export * from "../shared/storage/index.js";
export * from "../modules/catalog/index.js";
export * from "../modules/provider/index.js";
export * from "../modules/workflow/index.js";
export * from "../modules/system/index.js";
export * from "../modules/sources/index.js";
export * from "../modules/agent/index.js";
export * from "../modules/entities/index.js";
export * from "../modules/organize/index.js";
export * from "../modules/content/index.js";
export * from "../modules/board/index.js";
export * from "../modules/topics/index.js";
export * from "../modules/story/index.js";
