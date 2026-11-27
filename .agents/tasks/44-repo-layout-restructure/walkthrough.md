# Task 44 Walkthrough：仓库目录重构

> 本文件为 Task 44 活跃过程与验证主记录；已合并的早期阶段（阶段 0–3a）因体积治理上限（≤ 30 KB）封口归档至子分册：
>
> | 分册 | 覆盖范围 | 封口状态 |
> | --- | --- | --- |
> | [阶段 0 与阶段 1 记录](walkthrough/stages-0-to-1.md) | 阶段 0 基线冻结、首轮确认、选项 A 拆测试、阶段 1 根目录与文档迁移 | 已封口（2026-11-25） |
> | [阶段 2 与阶段 3a 记录](walkthrough/stages-2-to-3a.md) | 阶段 2 前端 MVVM 重构、阶段 3a `@cosmos/api-views` 与 `@cosmos/plugin-sdk` 拆包（已合并 `cef623a`） | 已封口（2026-11-25） |

---

## 13. 阶段 3b-1 · 后端合并与模块化（2026-11-25）

### 13.1 维护者书面确认（前置门禁 D30）

2026-11-25 维护者在完整审阅四项明细后书面确认全部同意，并授权创建独立分支与 worktree 启动阶段 3b-1：

1. **模块矩阵**：确认 12 个业务模块无环 DAG（`catalog`, `provider`, `workflow` → `system`, `sources`, `agent`, `entities`, `organize` → `content` → `board` → `topics` → `story`）与 3 处破环设计（`BoardTargetReaderPort` / `OrganizeTargetReaderPort`、采集入库拆分编排、`UserDataExportReaderPort` / `StorageStatsReaderPort`）。
2. **54 表 + 1 虚表写入所有权**：确认每张 Prisma 表与 `entry_search` FTS5 虚表唯一写入模块归属（含 `DomainEvent` 归 `workflow`、`SavedView` 归 `organize`、`StoryEntity` 归 `entities`、`TopicMembership` 归 `topics`、`EntryStoryLink` 归 `story`）。
3. **事务边界**：确认 `UnitOfWork` 显式传 `TransactionContext`（禁止 `AsyncLocalStorage` 与嵌套事务）、7 处跨业务模块原子事务（含 `media.ts` 中 `setWorkflowIngestCheckpoint` 归 `sources`、`completeRun` 归 `workflow`）及 14 处文件 I/O（模型凭证 / 媒体 Blob）留在事务外补偿。
4. **`catalog` 归属**：确认独立为第 12 个叶子模块 `modules/catalog`。

### 13.2 实施内容（worktree `.worktree/task44-stage3b1-backend-merge`，分支 `feat/task44-stage3b1-backend-merge`，基准 `cef623a`）

1. **`apps/backend` 骨架、Prisma 与 `shared/` 层**：
   - 新建 `apps/backend/{package.json,tsconfig.json,tsconfig.build.json,test/tsconfig.json}`，原样迁入 `apps/backend/prisma/`（含 `schema.prisma` 与全部 46 个历史迁移）。
   - `shared/storage/` 落地不透明 `TransactionContext` + `UnitOfWork` + `PrismaUnitOfWork`（`WeakMap` 绑定 Prisma 事务客户端，应用层与端口签名零 Prisma 类型泄漏）、向上查找 `package.json` 的 `prisma-cli.ts`、`BackendStorageRuntime`、`FileBlobStore`、`FileSecretStore`、`schema-template.ts`、`storage-helpers.ts`。
   - `shared/primitives/` 仅保留至少 2 个真实业务模块消费的原语（`enums.ts`、`errors.ts`、`internal.ts`、`public-address.ts`、`result-types.ts`）；原 `internals.ts`（仅 Worker 使用）归入 `worker/failure-helpers.ts`。
   - `shared/http/` 收纳模型配置 body parser/trust/write-policy、请求日志拦截器/异常过滤器与 Webhook 限流器。
2. **拆解 `sources.ts` 基线文件并落地 12 个业务模块（彻底拆除原 24 层仓储继承链）**：
   - 原超标基线文件 `packages/storage-prisma/src/repository/sources.ts`（34.7 KB）拆分为 `sources-adapter.ts`（9.0 KB）、`collection-plans-adapter.ts`（8.6 KB）、`connections-adapter.ts`（6.4 KB）、`webhook-entries-adapter.ts`（5.5 KB）以及 `modules/system/adapters/system-backup-adapter.ts`，并从 `docs/doc-governance/code-baseline.json` 移除其旧键。
   - 12 个业务模块（`catalog`、`provider`、`workflow`、`system`、`sources`、`agent`、`entities`、`organize`、`content`、`board`、`topics`、`story`）各自独立实现领域规则、端口、用例、适配器与公开 `index.ts`，每张表只由唯一所有者写入；7 处跨模块事务（`#46`、`#58`、`#72`、`#74`、`#81`、`#82`、`#85`）全部通过 `UnitOfWork.run(tx)` 协调所有者端口原子提交。
3. **方案 A 双组合根、双入口与过渡 `AppController`**：
   - `composition/core.ts` 只构建核心依赖与 12 个模块，零 `worker/`、`plugins/`、Nest HTTP 引用；`composition/worker.ts` 复用 `core.ts` 追加 `@cosmos/plugin-collectors`、媒体执行器、Worker Admin、Workflow Host 与 `WorkerRuntime`。
   - `entries/api.ts` 与 `entries/worker.ts` 保持双进程独立；`app.controller.ts`（及 `app.controller/*.ts`）按主册 D27 暂留为 3b-1 过渡例外（3b-2 拆除），由 `composition/prisma-cosmos-repository.ts` 薄门面委托给 12 个模块适配器。
   - `worker/workflow-ingest.ts` 拆出 `worker/workflow-ingest-types.ts`，全部 892 个代码与测试文件均落在体积门禁健康区（零新增超标）。
4. **外部路径切换、Task 39 迁移与旧内部包退化**：
   - `fixtures/rss/` 迁入 `apps/backend/test/fixtures/rss/`，更新 `plugins/rss/src/index.ts` 与 `scripts/e2e/rss-fixture-server.ts`。
   - Task 39 的 5 个可执行资产迁入 `scripts/acceptance/pi-ai-adapter/`，更新 `scripts/acceptance/` 下 5 处 harness 引用与 Task 39 README 链接（正文不动，遵守 D15）；`story-agent-isolation.ts` 与 `connection-smoke-harness.ts` 固定 `historicalSchemaPrefix = "packages/storage-prisma/prisma"` 读历史提交、`workingSchemaPrefix = "apps/backend/prisma"` 读工作树叠加层。
   - 同步更新 `scripts/{prisma,dev,dev-service,smoke-node.ps1}`、`scripts/e2e/*`、`docker/{Dockerfile,compose.yml,start-api.sh}`、`package.json`、`config/vitest.*.config.ts` 与 `bun.lock`。
   - 8 个已合并旧目录（`apps/{api,worker}`、`packages/{application,domain,storage-prisma,blob-store,agent-pi-ai,worker-admin}`）清空已迁源码与测试并退化为单行占位 `src/index.ts`，留待 3c 删除。
5. **三项 CI 边界检查落地并挂入 `.github/workflows/ci.yml`（`quality` job `typecheck` 之后）**：
   - `scripts/ci/check-entry-closure.ts`（基于 `madge` 验证 API 入口完整闭包不触及 `worker/`、`plugins/` 或未解析导入）
   - `scripts/ci/check-module-boundaries.ts`（拦截跨模块深引用、DAG 越界、Controller 直连 adapter 与模块/文件级循环依赖）
   - `scripts/ci/check-shared.ts`（强制 `shared/primitives/` 每文件 ≥ 2 个业务模块消费且禁止 `utils/`/`lib/`/`helpers/`）

### 13.3 测试迁移与 D30 行为能力映射表

| 旧来源 | 数量 | 新落点 | 变化说明 |
| --- | --- | --- | --- |
| `e2e/*.e2e.test.ts` | 7 | `apps/backend/test/e2e/` | 原样迁移，启动 `apps/backend/dist/entries/{api,worker}.js`；覆盖 7 文件 / 13 用例零减少 |
| `apps/api/src/*.test.ts` (+ 1 fixture) | 33 | `apps/backend/test/{composition,shared/http,modules/{provider,sources,system,story}}/` | 全量迁入；活动路由快照迁至 `apps/backend/test/composition/route-snapshot-app.controller.txt`（表头 `122 -> 130`，历史 G03 快照不动），守卫验证 137 + 4 条路由 |
| `apps/worker/src/*.test.ts` (+ 1 fixture) | 13 | `apps/backend/test/worker/` | 全量迁入（含 1 个 property test） |
| `packages/application/src/*.test.ts` (+ 2 fixtures) | 37 | `apps/backend/test/{modules/*,worker,shared/primitives,composition,fixtures}/` | 36 个业务单测/property 全量迁入；1 个 `entry-contract.test.ts` 随内部包合并退役 |
| `packages/domain/src/*.test.ts` | 3 | `apps/backend/test/modules/story/` | 2 个规则单测迁入；1 个 `entry-contract.test.ts` 退役 |
| `packages/storage-prisma/src/*.test.ts` (+ 6 fixtures) | 83 | `apps/backend/test/{modules/*,shared/storage,composition,fixtures}/` | 82 个仓储/迁移/property 测试与夹具全量迁入；1 个 `entry-contract.test.ts` 退役 |
| `packages/{blob-store,agent-pi-ai,worker-admin}/src/*.test.ts` | 6 | `apps/backend/test/{shared/storage,modules/agent,worker}/` | 5 个行为单测迁入；1 个 `worker-admin/entry-contract.test.ts` 退役 |
| `.agents/tasks/39-pi-ai-adapter/*.test.ts` | 2 | `scripts/acceptance/pi-ai-adapter/` | 随 Task 39 可执行资产迁入验收目录，由 `vitest.acceptance.config.ts` 自动收集 |
| **新增** `UnitOfWork` 跨模块回滚测试 | +1 | `apps/backend/test/shared/storage/unit-of-work.test.ts` | 验证同 `TransactionContext` 传递、伪造令牌拦截，以及 `mergeStories` 中途端口失败后 `Entry`/`TopicMembership`/`LabelAssignment`/`StoryAlias` 原子回滚 |

### 13.4 验证记录（阶段 3b-1）

| 命令 | 实际结果 |
| --- | --- |
| `bun install && bun install --frozen-lockfile` | **PASS**（1000 installs / 1075 packages，锁文件与工作区一致） |
| `bun run db:validate && bun run db:generate` | **PASS**（`apps/backend/prisma/schema.prisma` 有效，Prisma Client 6.19.3 生成成功） |
| `COSMOS_DATA_ROOT=".agent/tmp/iso-migrate-test" bun run db:migrate` | **PASS**（46 个历史迁移在隔离库全部部署通过） |
| `bun run typecheck` | **PASS**（全部工作区包 + `apps/backend` 源码与 180 个测试 + `apps/web` 零报错） |
| `bun run build` | **PASS**（`build:packages` + `build:backend` + `build:web` 全绿） |
| `bun run scripts/ci/check-entry-closure.ts` | **PASS**（API 闭包 224 文件，0 worker/plugin 命中，0 未解析相对导入）；反例验证 exit 1 拦截 |
| `bun run scripts/ci/check-module-boundaries.ts` | **PASS**（244 文件 / 12 模块，0 深引用，0 Controller→adapter，0 环）；反例验证 exit 1 拦截 |
| `bun run scripts/ci/check-shared.ts` | **PASS**（5 个 `shared/primitives` 文件均 ≥ 2 模块消费，0 禁止目录）；反例验证 exit 1 拦截 |
| `bun run test`（带 `TMPDIR="$PWD/.agent/tmp/vt"`） | **235/236 文件 / 1575/1578 用例 PASS**（仅 `prisma-cli.test.ts` 3 条因仓库内 `TMPDIR` 向上命中主 `node_modules` 的已知环境限制；默认 OS 临时目录单跑 `prisma-cli.test.ts` **7/7 PASS**） |
| `bunx vitest run apps/backend/test/shared/storage/unit-of-work.test.ts` | **PASS**（2/2，跨模块中途失败原子回滚通过） |
| `bunx vitest run apps/backend/test/composition/app.controller.route-table.test.ts` | **PASS**（130+7=137 条 AppController 路由 + 4 条 StoryDeepRead 路由零差异） |
| `bun run test:property` | **PASS**（3/3 文件，4/4 用例全绿） |
| `bun run test:e2e` | **PASS**（7/7 文件，13/13 进程 E2E 全绿，含 `api-worker-independence`） |
| `env -u COSMOS_TEST_API_KEY -u COSMOS_AGENT_API_KEY bun run test:acceptance` | **PASS**（7/7 文件，90/90 用例全绿，含迁入 `scripts/acceptance/pi-ai-adapter/` 的 2 份测试） |
| 双入口冷启动（Node `dist/entries/{api,worker}.js`）+ 热启动（`dev:api` tsx watch / `dev:worker` bun watch）与 `SIGINT`/`SIGTERM` 退出 | **PASS**（4 种模式均 `/readyz` 返回 ready 且信号正常退出） |
| `bun run docs:check` | **PASS**（`failures: []`，扫描 1500+ 文件） |
| `python scripts/size-governance.py`（docs + code/tests 双轨） | **PASS**（`sources.ts` 已从 `code-baseline.json` 移除，零新增超标） |
| `git diff --check` | **PASS**（零空白或 EOF 错误） |

### 13.5 未验证边界与偏差

- **Docker 实跑未执行（按 D32 显式登记）**：本机装有 Docker CLI 29.7.2，但 Docker daemon 未启动（`docker info` 不可达），因此 `bun run test:docker` 尚未在本机实跑；须在具备 Docker 运行环境的机器上于阶段 3c / 阶段 4 收口前补跑通过。
- **阶段边界未运行项**：`AppController` 137 条路由拆分与全量浏览器 E2E（`test:browser`）按主册 §9 属于阶段 3b-2；8 个旧目录物理删除属于阶段 3c；`windows-smoke` 与稳定文档收口属于阶段 4。
- **一处顺带修复的真实缺陷**：迁入 `shared/storage/storage-helpers.ts` 时发现 `parseIdList` 误写成 JSON 解析导致 SavedView 过滤失效，已被 `user-organization-domain.test.ts` 拦截并修复为逗号分隔解析。
- **一处环境说明**：本机 shell 环境变量预置了 `COSMOS_TEST_API_KEY` / `COSMOS_AGENT_API_KEY`，导致 `test:acceptance` 的交互终端守卫测试命中“拒绝环境变量凭证”前置检查；清除这两个环境变量后 7/7 验收套件 90/90 全部通过。

### 13.6 文档影响结论（阶段 3b-1）

- **需更新（已在本切片更新）**：
  - 拆分 Task 44 `walkthrough.md` 的已封口阶段 0–3a 至 `walkthrough/{stages-0-to-1,stages-2-to-3a}.md`，并在 `walkthrough.md` 新增 §13 与更新 `README.md` 状态。
  - 修复 37 份文档中因后端源码/测试迁入 `apps/backend/` 而指向旧路径的 182 条相对链接（含 `docs/adr/0034-artifact-revision-v1.md` 的 10 条源码链接与 Task 39 README 的 5 条资产链接，正文未改）。
  - 为被触及的 `history-old-schema-upgrade.md` 补齐标准分册 frontmatter 元数据。
- **无需更新**：`docs/architecture/` §14 与 `docs/adr/0003-service-worker-api-boundaries.md` 按主册 D25 留待 3b-2 拆完 `AppController` 后同 PR 更新；`docs/requirements/**` 原话不动。

---

## 14. 阶段 3b-2 · 控制器拆分与 Zod Pipe（2026-11-25）

### 14.1 实施内容（worktree `.worktree/task44-stage3b2-controller-split`，分支 `feat/task44-stage3b2-controller-split`，基准 `fbc75f3`）

1. **通用参数级 Zod 校验管道与共享 HTTP 工具（`apps/backend/src/shared/http/`）**：
   - 新增 `schema-pipe.ts`（`SchemaPipe` + `parseWithSchema` + `buildValidationException`），以 `@cosmos/api-views` Zod schema 作为 HTTP 入参字段、转换与校验的唯一来源，按既有路由错误信封与状态码抛出 `BadRequestException`（支持默认 `{}` 可选空体与特定路由自定义错误消息）。
   - 新增 `http-errors.ts` 收纳共享 HTTP 错误漏斗与分页/参数原语（`throwValidationError`、`requireIdempotencyKey`、`mapDomainCommandError`、`clampLimit`、`parsePositiveInteger`、`catalogPage`、`exportFileName`）。
2. **拆除 `AppController`（137 条路由）并归入 10 个业务模块控制器与 Nest 模块**：
   - 物理删除 `apps/backend/src/app.controller.ts`、`apps/backend/src/app.controller/*`（7 份继承链切片）与 `apps/backend/src/composition/app-controller-deps.ts`。
   - 10 个业务模块各自落地窄 HTTP 端口（`ports/*-http.port.ts`）、`dto/*.dto.ts`（仅绑定 `api-views` schema 到 `SchemaPipe`，不另建响应 DTO）、`controller/*.controller.ts`（零 import `adapters/`）与动态模块 `module.ts`（`.register(options)`）：
     - `catalog`：`CatalogController`（7 条）+ `CatalogModule`
     - `system`：`SystemOperationsController`（7 条）+ 既有 `SystemConfigController`（4 条）→ `SystemModule`（11 条）
     - `workflow`：`WorkflowController`（11 条，含 `@Sse("events")`）+ `WorkflowModule`
     - `sources`：`SourcesController`（14 条）+ `ConnectionsController`（10 条，含 `POST /imports/connector-state` 64 KB 前置体积守卫）+ 既有 `HookController`（1 条，改为注入 `SOURCES_WEBHOOK_PORT` 脱离 `COSMOS_PRODUCT_PORT`）→ `SourcesModule`（25 条）
     - `entities`：`EntitiesController`（10 条）+ `EntitiesModule`
     - `organize`：`OrganizeController`（25 条）+ `OrganizeModule`
     - `content`：`ContentController`（13 条，含 `public-projection.ts`）+ `ContentModule`
     - `board`：`BoardController`（18 条）+ `BoardModule`
     - `topics`：`TopicsController`（9 条）+ `TopicsModule`
     - `story`：`StoryController`（13 条）+ 既有 `StoryDeepReadController`（4 条）→ `StoryModule`（17 条）
   - 加上既有 `ModelConfigurationModule`（4 个控制器 14 条），`AppModule` 变为纯组合根模块（`imports` 11 个功能模块，零 `controllers`、零 `AppController`、零 `COSMOS_PRODUCT_PORT`、零 `PrismaCosmosRepository`）；新增 `composition/http-ports.ts` 将 `BackendCore` 投影为各模块窄 HTTP 端口；`entries/api.ts` 改为直接驱动 `cosmosCore.initialize()` / `cosmosCore.close()`。
3. **收紧 CI 边界守卫**：
   - 移除 `scripts/ci/check-module-boundaries.ts` 中的 `isTransitionalAppController` 临时例外，并显式阻断 `app.controller.ts` / `app.controller/` 再次出现（反例验证 `--root .agent/tmp/neg-app-ctrl` 返回 **exit 1**）。
4. **全量 160 条路由守卫与迁移前/后同口径反射证据**：
   - 新建 `apps/backend/test/composition/api-route-table.test.ts`（取代旧 `app.controller.route-table.test.ts` 与 `route-snapshot-app.controller.txt`），递归遍历 `AppModule` 静态与动态模块注册表，按 `entries/api.ts` 相同前缀/排除规则生成公开路由，与阶段 0 `baselines/routes-snapshot.json` 做零差异比对：
     - **迁移前（3b-1）同口径反射实测**：8 个控制器、160 条路由（160 唯一）、SSE 1 条（`GET /api/v1/events`）、前缀排除 1 条（`POST /hooks/collection-plans/:token`）、与阶段 0 基线差异 `extra: [] / missing: []`。
     - **迁移后（3b-2）同口径反射实测**：18 个控制器、160 条路由（160 唯一）、SSE 1 条（`GET /api/v1/events`）、前缀排除 1 条（`POST /hooks/collection-plans/:token`）、与阶段 0 基线差异 `extra: [] / missing: []`（零差异）。

### 14.2 测试迁移与 D30 行为能力映射表

| 旧测试文件 | 新落点 | 覆盖说明 |
| --- | --- | --- |
| `app.controller.route-table.test.ts` + `route-snapshot-app.controller.txt` | `apps/backend/test/composition/api-route-table.test.ts` | 升级为 `AppModule` 递归反射比对阶段 0 160 条全量路由零差异（含 SSE、前缀排除、10 条显式 body parser 核对） |
| `app.controller.collection-plan.test.ts` + `app.controller.sources.test.ts` | `apps/backend/test/modules/sources/sources.controller.test.ts`（`attempts`/`attempt` 归 `workflow.controller.test.ts`） | 保留全部计划/来源/探测/删除/运行冲突断言，经 `withPipes` 真实执行参数级 `SchemaPipe` |
| `app.controller.connection.test.ts` + `app.controller.connector-state.test.ts` | `apps/backend/test/modules/sources/connections.controller.test.ts` | 保留全部连接、探测与连接器状态导出/64 KB 体积上限/导入断言 |
| `app.controller.run-control.test.ts` + `app.controller.runs.test.ts` | `apps/backend/test/modules/workflow/workflow.controller.test.ts`（`media-cleanup` 归 `content.controller.test.ts`） | 保留全部取消/恢复/重跑/列表/SSE 回放超窗/WorkflowRun 投影与 Attempt 断言 |
| `app.controller.content.test.ts` + `app.controller.entry-relation.test.ts` + `app.controller.structured-content.test.ts`（内容段） | `apps/backend/test/modules/content/content.controller.test.ts` | 保留全部本地媒体流、Entry 关系、结构化内容/重建/选择与媒体清理断言 |
| `app.controller.story-domain.test.ts`（Story/Entry-Story 段）+ `app.controller.structured-content.test.ts`（StoryAgent 段） | `apps/backend/test/modules/story/story.controller.test.ts` | 保留全部 Story 合并/拆分/迁移/子类型/Entry-Story 证据与 Story Agent 候选生成/决策断言 |
| `app.controller.story-domain.test.ts`（Topic 段 / Entity 段） | `apps/backend/test/modules/topics/topics.controller.test.ts`、`apps/backend/test/modules/entities/entities.controller.test.ts` | 拆回所属模块测试树，保留全部 400/404/409 断言 |
| `app.controller.user-organization.test.ts` | `apps/backend/test/modules/organize/organize.controller.test.ts`、`apps/backend/test/modules/board/board.controller.test.ts` | 按 `organize` 与 `board` 拆回所属模块测试树，保留全部断言 |
| `app.controller.export.test.ts` | `apps/backend/test/modules/system/system-operations.controller.test.ts` | 迁移至 `system` 模块，保留附件下载与文件名清理断言 |
| `app.controller.public-projection.test.ts` | `apps/backend/test/composition/public-projection.test.ts` | 改为横跨 `ContentController` 与 `StoryController` 验证 6 条读路由剥离 `storageKey` |
| `modules/sources/source-lifecycle.test.ts` | 原位更新 | 切换为 `SourcesController` + `withPipes` + `toPublicSource` |
| **新增** Nest Express 真实 HTTP 综合验收 | `apps/backend/test/composition/http-validation-and-guards.test.ts` | 真实 `NestFactory.create(AppModule.register(...))` + Express 实测：Zod 合法/非法/未知字段/Query/空体默认、400/403/404/409/413 错误信封、64 KB/16 KB 体积上限、Hook 前缀排除/认证/幂等、模型配置显式 body parser 顺序与 SSE `/api/v1/events` |

### 14.3 验证记录（阶段 3b-2）

| 命令 | 实际结果 |
| --- | --- |
| `bun run typecheck` | **PASS**（全仓包 + `apps/backend` 源码与测试 + `apps/web` 0 error） |
| `bun run build` | **PASS**（`build:packages` + `build:backend` + `build:web` 全绿） |
| `bun run scripts/ci/check-entry-closure.ts` | **PASS**（API 闭包 256 文件，0 worker/plugin 命中，0 未解析相对导入） |
| `bun run scripts/ci/check-module-boundaries.ts` | **PASS**（279 文件 / 12 模块，0 深引用，0 Controller→adapter，0 环；反例 `--root` 拦截 `app.controller.ts` exit 1） |
| `bun run scripts/ci/check-shared.ts` | **PASS**（5 个 `shared/primitives` 文件均 ≥ 2 模块消费，0 禁止目录） |
| `bunx vitest run apps/backend/test/composition/api-route-table.test.ts` | **PASS**（5/5，18 控制器 / 160 路由零差异） |
| `bunx vitest run apps/backend/test/composition/http-validation-and-guards.test.ts` | **PASS**（5/5，真实 Nest HTTP + SQLite 全链路） |
| `bun run test`（带 `TMPDIR="$PWD/.agent/tmp/vt"`） | **234/235 文件 / 1529/1532 用例 PASS**（仅 `prisma-cli.test.ts` 3 条因仓库内 `TMPDIR` 命中主 `node_modules`；默认 OS tmpdir 单跑 `prisma-cli.test.ts` **7/7 PASS**） |
| `bun run test:property` | **PASS**（3/3 文件，4/4 用例） |
| `bun run test:e2e` | **PASS**（7/7 文件，13/13 进程 E2E 全绿） |
| `env -u COSMOS_TEST_API_KEY -u COSMOS_AGENT_API_KEY bun run test:acceptance` | **PASS**（7/7 文件，90/90 验收用例全绿） |
| `TMPDIR="$PWD/.agent/tmp/pw" ... bun run test:browser` | **PASS**（`exit 0`；**71 passed，1 flaky 重试通过，2 skipped，0 failed**，耗时 4.4m；1 次 flaky 为 `connection-visibility.spec.ts:59` 首次 `page.goto("/automation")` 命中 Windows 瞬时 `net::ERR_NO_BUFFER_SPACE`，retry #1 通过，非控制器拆分回归） |
| `bun run docs:check` | **PASS**（`failures: []`，扫描 1541 文件） |
| `python scripts/size-governance.py`（docs + code/tests） | **PASS**（扫描 462 文档 + 926 代码/测试，零新增超标） |
| `git diff --check` | **PASS** |

### 14.4 未验证边界与文档影响结论（阶段 3b-2）

- **未验证边界**：旧包/旧应用物理清理与最终 `bun run test:docker` 归阶段 3c；`windows-smoke` 与全仓终态文档收口归阶段 4。
- **文档影响结论 — 需更新（已同 PR 完成）**：
  - 更新[架构 §14（模块与仓库布局）](../../../docs/architecture/0001-cosmos-foundation/part-13-17.md#14-模块与仓库布局)至模块化单体 + 双进程双入口 + 12 模块 DAG 与 CI 边界约束，并保持健康区。
  - 定点修订 [ADR-0003](../../../docs/adr/0003-service-worker-api-boundaries.md#verification-requirements)，将 executable 隔离验收口径由构建级修订为进程级与入口依赖闭包级（保留原服务边界、禁止同步 execute、TaskStore 权威与调度决定）。
  - 更新 12 份文档（含 ADR-0034、提案、规格、Task 31/43）中指向已移除 `app.controller` 与旧路由测试的 23 条相对链接目标（不改历史正文，遵守 D15）。
  - 更新 Task 44 `README.md` 与 `walkthrough.md`（本节）。

---

## 15. 阶段 3c · 旧包清理（2026-11-25）

### 15.1 实施内容（worktree `.worktree/task44-stage3c-legacy-cleanup`，分支 `feat/task44-stage3c-legacy-cleanup`，基准 `747df8e`）

1. **物理删除 10 个已合并/已取代的旧工作区目录**：
   - 删除 `apps/api/`、`apps/worker/` → `apps/` 仅余 `{backend, web}`。
   - 删除 `packages/{agent-pi-ai, application, blob-store, contracts, domain, storage-prisma, transport-http, worker-admin}/` → `packages/` 仅余 `{api-views, logging, plugin-sdk}`。
   - `plugins/` 保持 `{collectors, rss}`。
2. **清理根 `package.json`、4 份 Vitest 配置、`docker/Dockerfile` 与残留脚本/测试引用**：
   - 根 `package.json` 删除 18 条旧包与旧应用脚本（`build:{contracts,domain,application,agent-pi-ai,storage,blob-store,worker-admin,transport,api,worker}`、`typecheck:{contracts,domain,application,agent-pi-ai,storage,blob-store,worker-admin,transport}`），将 `build:packages` / `typecheck:packages` 收敛为 `{plugin-sdk, api-views, logging, rss, collectors}`；同步将 `scripts/acceptance/{real-source-ingest-acceptance.ts,story-body-acceptance.ts,story-body-runner.test.ts}` 中的 `build:api` 切换为 `build:backend`。
   - `config/vitest.{config,acceptance.config,e2e.config,property.config}.ts` 移除全部 8 个已删除旧包的 `resolve.alias`。
   - `docker/Dockerfile` 移除 10 条旧目录 `COPY .../package.json`；`.github/workflows/ci.yml` 注释路径更新为 `apps/backend/src/shared/storage/prisma-cli.ts`。
   - `apps/backend/test/composition/catalog-manifest-only.test.ts` 按 ADR-0003 进程级与入口闭包级修订，改为校验 `apps/backend/src/entries/api.ts` 与 `composition/core.ts` 不含 `@cosmos/plugin-collectors`（不再读取已删除的 `apps/api/package.json`）；4 份 `model-provider-*.test.ts` 清除多余的旧 `@cosmos/application` 字符串替换与 `apps/api/` 路径标识。
3. **重生成 `bun.lock` 并清理历史重复键**：
   - 执行 `bun install` 移除 10 个已删工作区条目，清理 `bun.lock` 中 `apps/web` 处遗留的重复 `@cosmos/api-views` 键，随后 `bun install --frozen-lockfile` 0 warning、0 变更通过。
4. **全仓活跃代码与配置旧包引用清零验证**：
   - 对 `apps/`、`packages/`、`plugins/`、`config/`、`docker/`、`scripts/`、`.github/`、`package.json` 扫描 8 个旧包名与 `apps/{api,worker}/` 导入及配置引用：**0 命中**（后端合同 §7 明确规定的两处历史冻结 git commit 快照前缀 `packages/storage-prisma/prisma` 保留在 `scripts/acceptance/story-agent-isolation.ts` 与 `scripts/acceptance/pi-ai-adapter/connection-smoke-harness.ts`）。

### 15.2 D30 测试覆盖核对与验证记录（阶段 3c）

- **D30 能力核对**：本次删除 10 个旧目录均为 3a / 3b-1 / 3b-2 迁空后的占位壳，零测试文件随目录删除丢失；单测（235 文件 / 1532 用例）、属性测试（3 文件 / 4 用例）、进程 E2E（7 文件 / 13 用例）、验收层（7 文件 / 90 用例）与阶段 3b-2 数量完全一致。

| 命令 | 实际结果 |
| --- | --- |
| 目录终态检查（`ls -1 apps packages plugins`） | **PASS**（`apps/{backend,web}`、`packages/{api-views,logging,plugin-sdk}`、`plugins/{collectors,rss}`） |
| 活跃代码与配置旧包名扫描 | **PASS**（0 命中） |
| `bun install && bun install --frozen-lockfile` | **PASS**（0 warning，990 installs / 1065 packages，no changes） |
| `bun run db:validate && bun run db:generate` | **PASS**（`apps/backend/prisma/schema.prisma`） |
| `bun run typecheck` | **PASS**（全仓 0 error） |
| `bun run lint:web` | **PASS**（0 error，`check-web-layers.ts` PASS） |
| 3 项 `scripts/ci/check-*.ts` | **PASS**（API 闭包 256 文件、12 模块 279 文件、5 共享原语） |
| `bun run build` | **PASS**（`build:packages` + `build:backend` + `build:web`） |
| `bun run test`（带 `TMPDIR="$PWD/.agent/tmp/vt"`） | **234/235 文件 / 1529/1532 用例 PASS**（`prisma-cli.test.ts` 默认 OS tmpdir 单跑 **7/7 PASS**） |
| `bun run test:property` | **PASS**（3/3 文件，4/4 用例） |
| `bun run test:e2e`（独占重跑） | **PASS**（7/7 文件，13/13 用例；首次与 235 单测并发时 `recovery.e2e.test.ts` 1 次时序超时，独占运行全绿） |
| `env -u COSMOS_TEST_API_KEY -u COSMOS_AGENT_API_KEY bun run test:acceptance` | **PASS**（7/7 文件，90/90 用例） |
| `bun run docs:check` | **PASS**（`failures: []`，扫描 1494 文件） |
| `python scripts/size-governance.py`（docs + code/tests） | **PASS**（扫描 455 文档 + 916 代码/测试，零新增超标） |
| `git diff --check` | **PASS** |

### 15.3 未验证边界与文档影响结论（阶段 3c）

- **Docker 实跑未执行（按 D32 显式登记）**：本机 `docker info` 不可达（Docker daemon 未运行），`bun run test:docker` 尚未实跑；须在具备 Docker daemon 的环境中于阶段 4 整体收口前至少实跑通过 1 次，未实跑不得宣称重构整体完成。
- **文档影响结论 — 需更新（已同切片完成）**：
  - 修复 10 份文档（Task 31/32、`docs/architecture/README.md`、后端合同分册与 6 份 `docs/spec/` 文档）因物理删除旧目录导致的 17 条相对链接目标（不改历史正文，遵守 D15）。
  - 更新 Task 44 `README.md` 与 `walkthrough.md`（本节）。
  - 仓库布局 ADR（拟 0035）、代码约定、测试入口、`AGENTS.md` 规则、文档导航与仓库地图按主册 §9 归阶段 4 统一收口。
