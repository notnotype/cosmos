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
