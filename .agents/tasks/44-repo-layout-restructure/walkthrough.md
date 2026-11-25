# Task 44 Walkthrough：仓库目录重构

> 本文件是 Task 44 的唯一 append-only 过程、决策、偏差与验证记录。任务摘要与当前门禁状态见 [`README.md`](README.md)。

## 1. User Request / Topic

- 维护者于 2026-11-23 批准使用 Task 编号 **44**，要求先提交方案修订（4 份文档，已提交为 `36d749f4ee`），随后启动**阶段 0 · 冻结基线**。
- 实施基准提交：`36d749f4eef6ad077e656e4d77c111f919362534`（`master`）。

## 2. 目标、范围与不在范围内

- **总目标**：按 [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（含 D29 重写定位与 D30–D33 统一验收口径）将仓库演进为前端 MVVM + 后端模块化单体（双进程）+ 3 个共享包 + 镜像分离测试树。
- **阶段 0 范围**：建立 Task 44；产出全仓 9 份机器可读 JSON 基线与可重放校验脚本 `baselines/verify-phase0.ts`；识别并固化 `catalog` 归属、54 张表写入所有权、12 模块无环 DAG 及 117 处事务边界，供维护者书面确认。
- **阶段 0 不在范围内**：不移动任何源码/配置/文档文件，不修改业务代码、路由、Prisma schema 或 `package.json`，不创建分支/worktree/PR。

## 3. 阶段 0 盘点结果与机器可读资产

所有机器可读基线位于 `.agents/tasks/44-repo-layout-restructure/baselines/`，由 [`verify-phase0.ts`](baselines/verify-phase0.ts) 实时重放核验：

| 清单文件 | 冻结内容与实测基线 | 对应后续阶段 |
| --- | --- | --- |
| `root-whitelist.json` | 根目录现跟踪 **36 项**（24 文件、12 目录，含 `.local/`），文件系统（不含 `.git`）**44 项**；终态跟踪白名单 **27 项**（含新建 `config/`，保留 `vitest.config.ts` 根薄转发与 `.local/`），本地忽略白名单 10 项。 | 阶段 1 / 阶段 4 |
| `routes-snapshot.json` | 通过 Nest `MetadataScanner` 实测冻结 **8 控制器、160 条路由、0 重复**：`AppController` 137、`ConfiguredModelController` 5、`SystemConfigController` 4、`StoryDeepReadController` 4、`ModelProviderController` 4、`ModelProviderWriteController` 4、`HookController` 1（`POST /hooks/collection-plans/:token`，排除 `/api/v1` 前缀）、`ProviderModelDiscoveryController` 1；SSE 1 条（`GET /api/v1/events`）；显式 body parser 路由 11 条。 | 阶段 3b-1 / 3b-2 |
| `prisma-table-ownership.json` | 冻结全部 **54 张 Prisma 表** + `entry_search` FTS5 虚表（归 `content`）的唯一写入模块与跨模块端口，以及 12 模块严格无环 DAG（Kahn 拓扑排序验证通过）。 | 阶段 3b-1 前确认 |
| `backend-file-matrix.json` | 冻结 8 个后端工作区共 **206 个生产源码文件**与 **167 个测试文件**的逐文件模块/分层落点与拆分标记（含 `sources.ts`、`views.ts`、`helpers-4.ts`、`repository-port.ts`）。 | 阶段 3b-1 / 3b-2 |
| `backend-transactions-matrix.json` | 冻结全部 **117 处 `$transaction()` 调用点**（分布于 36 个文件，0 匿名方法），标出读写表、事务外副作用（Blob/SecretStore I/O）与 **7 处跨模块事务**。 | 阶段 3b-1 前确认 |
| `export-surfaces-and-refs.json` | 冻结 **7 组 `entry-surface.txt`/入口合同**、`@cosmos/plugin-sdk` 与 `@cosmos/api-views` 拆分边界、阶段 3c 删旧包清单（8 旧包 + 2 旧应用），以及 `scripts/`、`docker/`、`.github/`、`package.json`、Task 39 共 **46 个文件**的旧路径/旧包引用。 | 阶段 3a / 3b-1 / 3c |
| `test-discovery-baseline.json` | 实跑 6 层测试运行器发现清单：**unit 240（1598 用例）+ property 3（4）+ e2e 7（13）+ acceptance 7（90）+ browser 31（74）+ componentLab 9（64）= 297 文件（1843 用例）**，与全仓 `git ls-files` 的 297 个测试文件 **100% 精确重合（0 孤儿、0 重复）**。 | 阶段 1–4 |
| `frontend-baseline.json` | 冻结 `inline-copy-baseline.json` **43 键 / 700 命中**及 MVVM 目标路径、`components.json` 别名（`@/components` 99 文件、`@/lib` 37 文件、`@/hooks` 0 文件）、3 个清零目录（`app/home/` 11、`app/(shell)/home/` 1、`apps/web/src/lib/` 15）、`theme` 4 文件、`instrumentation.ts` 原地保留、以及 `code-baseline.json` 全部 6 项（其中 4 项须拆分）。 | 阶段 2 / 3b-1 |
| `docs-migration-baseline.json` | 冻结 **23 份迁移文档**、`CONTEXT.md`（38,270 B / 402 行）4 册拆分计划、`PROJECT-STATUS/` 88 条链接（45 现已断 + 37 下移两层必改 + 6 内部，11 `parent`）、`Phase-2-UNDO` 链接与 1 `parent`、`ADR-0034` 10 条源码链接，以及全仓 451 份 Markdown 中 **513 条指向迁移路径的相对链接**。 | 阶段 1 / 4 |

## 4. 关键技术发现与进 3b 前待维护者拍板项

阶段 0 实测暴露了 4 处必须提前拍板的结构事实（已在 `prisma-table-ownership.json` 与 `backend-transactions-matrix.json` 中固化方案）：

1. **`catalog` 建议独立为 `modules/catalog`（回应 D28 与后端合同 §3）**：
   - 实测 `packages/application/src/catalog.ts` 仅依赖 `@cosmos/contracts` 的 `ConnectorDescriptor`（零业务模块与零表依赖），而 `system`（`SystemConfig`）读 `ModelProvider`/`ConfiguredModel` 依赖 `provider`。
   - 若把 `catalog` 留在 `modules/system`，会导致 `sources` 与 `workflow` 经 `system` 传递耦合到 `provider`。将 `catalog` 独立为叶子模块 `modules/catalog`，12 模块可形成清晰 DAG：`catalog, provider, workflow -> system, sources, entities, organize, agent -> content -> board -> topics -> story`。
2. **三处潜在模块环的破环方案**：
   - `board <-> story / topics`：`board` 拥有 `SpotlightPlacement` 并提供 `SpotlightPlacementWriterPort` 供 `topics`/`story` 在事务内调用；`board` 校验/水合多态目标（`Story`/`Topic`）改走 `composition/core.ts` 注入的 `BoardTargetReaderPort`，消除反向编译依赖。
   - `content <-> story`（原 `helpers-4.ts:74` `persistIngestItemInternal`）：`story` 位于 `content` 之上，调用 `content` 的 `EntryStoryAssignmentWriterPort`；采集入库拆成 `content.ContentIngestPort` + `story.StoryProjectionWriterPort`，由上层 ingest 编排在单一 `UnitOfWork` 事务中顺序调用。
   - `system -> 全业务模块`（`user-data-export` 与 `storage-stats`）：通过 `composition/core.ts` 注入只读统计/导出聚合端口，不让 `system` 反向依赖业务模块。
3. **7 处跨模块事务均走 `UnitOfWork` 单一事务提交**：
   - `#46 helpers-4.ts:74 persistIngestItemInternal`（`content + story + workflow`）
   - `#58 media.ts:362 setWorkflowIngestCheckpoint`（`sources + workflow`）
   - `#72 stories.ts:30 moveEntryToStory`（`content + story`）
   - `#74 stories.ts:223 splitStory`（`content + entities + story + topics`）
   - `#81 story-merge.ts:36 mergeStories`（`board + content + entities + organize + story + topics`）
   - `#82 story-user-state-migration.ts:130 migrateStoryUserState`（`board + organize`）
   - `#85 topics.ts:166 mergeTopics`（`board + topics`）
   - `DomainEvent` 唯一写入所有者定为 `workflow`（通过事务内 `DomainEventWriterPort` 被各业务模块复用）。
4. **阶段 0 实测发现的 4 个细节偏差与既有基线缺陷（已纳入基线防漏）**：
   - 根目录 `.local/` 含被跟踪文件 `.local/README.md`，因此归入终态跟踪白名单（共 27 项）。
   - `docs/Phase-2-UNDO/history-*.md` 内部含有 `../../docs/...` 与 `../../.agents/...` 链接，阶段 1 随目录迁入 `docs/history/Phase-2-UNDO/` 时须同步增加一层 `../`（已记入 `docs-migration-baseline.json`）。
   - 干净 checkout 若未先构建 `packages/*`，Node 侧 Playwright 与 `tsx` 读取 `packages/*/dist` 会报缺少 Task 43 新增导出；阶段 0 验证时执行了 `bun run build:packages`（仅更新 gitignored `dist/`）。
   - **既有 `master` 基线缺陷（重要发现）**：按 `.github/workflows/ci.yml` 第 53 行实跑代码+测试体积门禁时，`packages/storage-prisma/src/story-deep-read-repository.test.ts`（Task 43 引入，35.99 KB / 约 9.2k token）已超 30 KB / 9000 token 警戒线且未登记在 `code-baseline.json`，导致当前基线在 CI Docs job 代码轨道即为红（本切片新增的 `verify-phase0.ts` 为 13.07 KB / 219 行，零违规）。建议在阶段 1 前或阶段 1 顺带先拆该测试文件，或在 3b-1 迁后端测试时拆分，由维护者拍板。

## 5. 验证记录（阶段 0）

| 命令 | 实际结果 |
| --- | --- |
| `bun run build:packages` | 通过（构建 11 个工作区包至 gitignored `dist/`，使 Node/Playwright/tsx 实测发现可执行） |
| `bun run .agents/tasks/44-repo-layout-restructure/baselines/verify-phase0.ts` | **PASS**：12 项基线零差异通过（`rootTrackedEntries: 36`、`controllers: 8`、`routes: 160`、`prismaModels: 54`、`moduleDagNodes: 12`、`backendProdFiles: 206`、`transactionSites: 117`、`entrySurfaces: 7`、`trackedTestFiles: 297`、`inlineCopyKeys: 43`、`movingDocs: 23`、`adr0034SourceLinks: 10`） |
| `bun run docs:check` | **PASS**（`failures: []`，检查 1393 个文件，Task 44 新增文档与 `.agents/tasks/README.md` 锚点及空白检查均通过） |
| `python scripts/size-governance.py -c docs --check --baseline docs/doc-governance/docs-baseline.json --fail-on-new` | **PASS**（含既有 `CONTEXT.md` warning；扫描 461 个文件，Task 44 新增 Markdown 全在健康区） |
| `python scripts/size-governance.py -c code tests --check --baseline docs/doc-governance/code-baseline.json --fail-on-new --warn-lines 800 --fail-lines 800 --entry-warn-lines 300 --entry-fail-lines 300` | **FAIL（既有基线 1 项违规，非本切片引入）**：扫描 791 个文件，`verify-phase0.ts` 零违规；既有 `packages/storage-prisma/src/story-deep-read-repository.test.ts`（35.99 KB / ~9.2k token）超警戒线未登记 |
| `git diff --check` | **PASS**（零空白或格式错误） |

- **未运行项**：阶段 0 未改动业务代码，未运行 `typecheck` / `test` / `test:e2e` / `test:browser` / `test:acceptance` / `test:docker`。

## 6. 文档影响结论（阶段 0）

- **需更新（已在本切片更新）**：新建 `.agents/tasks/44-repo-layout-restructure/{README.md,walkthrough.md,baselines/*}` 并在 `.agents/tasks/README.md` 登记 Task 44。
- **无需更新**：稳定权威文档（`docs/architecture/`、`docs/adr/`、`docs/spec/`、`docs/testing/`、`AGENTS.md`）按主册 §9 在对应实施阶段更新，阶段 0 不触碰。

## 7. 维护者确认记录（2026-11-23）

维护者于 2026-11-23 书面确认以下事项：

1. 提交阶段 0 基线产物。
2. 按选项 A 先拆分既有超警戒线的 `packages/storage-prisma/src/story-deep-read-repository.test.ts`，使 CI `Docs` job 代码轨道在阶段 1 前恢复全绿。
3. 批准新建独立分支与 `.worktree/task44-stage1-root-docs` 推进**阶段 1 · 根目录与文档**。
4. **进 3b 前后端结构确认通过**：同意 `modules/catalog` 独立为叶子模块、54 表唯一写入所有权、3 处破环设计（`BoardTargetReaderPort`、`ContentIngestPort`+`StoryProjectionWriterPort`、`UserDataExportReaderPort`/`StorageStatsReaderPort`）以及 7 处跨模块事务统一走 `UnitOfWork`。

## 8. 选项 A 与阶段 1 实施记录（2026-11-23 ~ 2026-11-24）

### 8.1 选项 A（前置基线修复）

- 已将 `packages/storage-prisma/src/story-deep-read-repository.test.ts`（35.99 KB）拆分为 `story-deep-read-repository.fixtures.ts` + `story-deep-read-repository.test.ts`（28 用例）+ `story-deep-read-repository-publish.test.ts`（14 用例），全部 42 用例与 `storage-prisma typecheck` 全绿，CI `code+tests` 体积门禁恢复 PASS；同步更新阶段 0 基线并提交至 `master`（`e4aa599688`）。

### 8.2 阶段 1 · 根目录与文档（worktree `.worktree/task44-stage1-root-docs`，分支 `feat/task44-stage1-root-docs`）

- **测试配置迁移**：新增 `config/{vitest.config.ts,vitest.property.config.ts,vitest.e2e.config.ts,vitest.acceptance.config.ts,playwright.config.ts,playwright.component-lab.config.ts}`（显式 `root: resolve(import.meta.dirname, "..")` 与 Playwright `webServer.cwd: ".."`），根 `vitest.config.ts` 改为单行薄转发，删除 5 份旧根配置并更新 `package.json` 测试脚本路径。
- **工作台拆分**：将原 `CONTEXT.md`（38.27 KB）拆分为 `docs/workbench/{README.md,01-core-language.md,02-architecture-review-2026-08.md,03-naming-and-deferrals.md}`，三份分册均补齐元数据并落在健康区（9.6–15.9 KB / 3.1k–5.2k token）；从 `docs/doc-governance/docs-baseline.json` 移除 `CONTEXT.md`（基线由 3 条降至 2 条）。
- **状态与历史迁移**：`PROJECT-STATUS.md` → `docs/status/README.md`，`PROJECT-STATUS/*` → `docs/status/history/*`（修复全部 45 条既有断链、37 条下移链接与 11 个 `parent`，并规范 5 份历史分册 frontmatter）；`docs/Phase-2-UNDO*` → `docs/history/Phase-2-UNDO*`（修复 `parent` 与相对链接，补齐 3 份历史分册 frontmatter）；`docs/{aegis,superpowers}/**` → `docs/research/history/{aegis,superpowers}/**`（逐文件追加历史工具工作材料性质说明）；同步重写全仓 55 份活跃 Markdown 内 94 条入链及 `README.md`、`docs/README.md`、`AGENTS.md` 入口说明（含修复 Task 40 `history-node-recovery.md` 缺失 frontmatter）。
- **文档检查升级**：`scripts/documentation-check/governance.ts` 将 `docs/status/README.md` 与 `docs/workbench/README.md` 纳入必选入口、将 `PROJECT-STATUS.md`/`PROJECT-STATUS/`/`CONTEXT.md` 列入已退休路径、将根 README SHA 报错指向 `docs/status/README.md`；`metadata.ts` 的 `correspondingMain()` 显式把 `docs/status/history/` 归属 `docs/status/README.md`；补 3 条单测覆盖新规则并更新 1 条旧 `PROJECT-STATUS.md` 夹具测试。

### 8.3 阶段 1 验证结果（worktree 内实测）

| 命令 | 实际结果 |
| --- | --- |
| `bun install --frozen-lockfile && bun run build:contracts && bun run db:generate` | **PASS**（worktree 依赖、合同构建与 Prisma Client 就绪） |
| 6 层测试发现零差异校验（`vitest list` × 4 + `playwright --list` × 2 对照阶段 0 基线） | **PASS**：unit 241/241、property 3/3、e2e 7/7、acceptance 7/7、browser 31/31、componentLab 9/9，全部 `match=true`（总计 298 文件） |
| `bunx vitest run scripts/documentation-check` | **PASS**（2 文件、50/50 用例通过） |
| `bun run scripts/check-documentation.ts --all` | **PASS**（`failures: []`，1399 文件、全仓活跃 Markdown 锚点与空白检查零失败） |
| `python scripts/size-governance.py -c docs --check --baseline docs/doc-governance/docs-baseline.json --fail-on-new` | **PASS**（扫描 464 文件，基线 2 条，无 `CONTEXT.md`） |
| `python scripts/size-governance.py -c code tests --check --baseline docs/doc-governance/code-baseline.json --fail-on-new --warn-lines 800 --fail-lines 800 --entry-warn-lines 300 --entry-fail-lines 300` | **PASS**（扫描 794 文件，基线 6 条，0 违规） |
| `git diff --check` | **PASS**（零格式与空白问题） |

- **未运行项**：`bun run docs:check:ci`（校验已提交 HEAD，须待维护者批准提交阶段 1 后在提交态执行）；阶段 1 未改动业务代码，未运行 `typecheck` / 全量单测 / E2E / 浏览器验收 / Docker。

### 8.4 文档影响结论（阶段 1）

- **需更新（已在本切片完成）**：`docs/status/**`、`docs/workbench/**`、`docs/history/Phase-2-UNDO*`、`docs/research/history/{aegis,superpowers}/**`、`docs/doc-governance/docs-baseline.json`、`docs/README.md`、`README.md`、`AGENTS.md`、55 份活跃 Markdown 入链与 Task 44 记录。
- **无需更新**：`docs/architecture/`、`docs/adr/`、`docs/spec/` 内容保持阶段 1 不动（仅重写指向迁出文档的相对链接），待后续代码阶段按主册 §9 更新。

## 9. Follow-ups

1. 请维护者审阅阶段 1 改动并确认是否提交、`docs:check:ci` 终验、合并至 `master` 及清理阶段 1 worktree。
2. 合并后申请建阶段 2 worktree 推进**阶段 2 · 前端 MVVM**。

## 10. 阶段 2 · 前端 MVVM 实施记录（2026-11-24）

worktree `.worktree/task44-stage2-frontend-mvvm`，分支 `feat/task44-stage2-frontend-mvvm`，基准 `e4aa599688`（阶段 1 合并后的 `master`）。

### 10.1 目录与分层

- `apps/web/src/` 收敛为四棵树：`app/`（Next 路由外壳）、`features/`（9 个业务域）、`shared/`（跨域 UI、主题、文案、HTTP 客户端）、`lab/`（组件实验室）。
- 9 个业务域按 `features/<域>/{model,view,viewmodel}` 落位：automation 16、board 11、entities 9、library 5、models 13、organize 8、story 48、system 5、topics 8 个源文件；`app/home`、`app/(shell)/home`、`src/lib` 已清零。
- 页面组件改为薄路由壳（`view/pages/<name>.tsx` 只做取数与组合），交互下沉到 `viewmodel/`，纯函数与类型进 `model/`。
- 分层不是只靠约定：`apps/web/eslint.config.mjs` 的 `no-restricted-imports` 禁止 `View` 直接导入 `@cosmos/transport-http`、禁止深链进其他域的 `view/`、`viewmodel/`、`model/`，跨域只走各域 `index.ts`；`scripts/ci/check-web-layers.ts` 补 eslint 表达不了的检查（跨域 barrel、页级 40 行、0 行零字节文件）。

### 10.2 测试树与配置

- 前端测试迁到 `apps/web/test/`：`browser/`（Playwright 真实应用）、`lab/`（组件实验室）、`unit/`（Vitest 单测），与源码同构；共 42 份 `.spec.ts` + 33 份 `.test.ts`。
- 6 份测试配置集中在 `config/`，根 `vitest.config.ts` 与两个根 Playwright 配置为薄转发；`apps/web/tsconfig.json` 的 vitest 包含规则同步到 `test/**`。

### 10.3 超警戒线文件拆分（阶段 2 门禁要求）

| 原文件 | 拆分结果 | 结果体积 |
| --- | --- | --- |
| `component-lab/product-fixtures.tsx`（43.97 KB） | `lab/fixtures/{shared,automation-source,automation-runs,library,story,board}.{ts,tsx}` + 稳定 barrel | 7.3 / 5.0 / 13.2 / 3.5 / 14.8 / 5.4 KB |
| `components/cosmos/collection-plan-list.tsx`（44.46 KB） | `features/automation/view/collection-plan-list/{format,icon-action,media-policy-form,media-cleanup}.{ts,tsx}` + 主文件 | 3.8 / 2.8 / 10.5 / 4.4 KB；主文件 27.0 KB |
| `components/cosmos/story-edit-panel.tsx`（30.13 KB） | `features/story/view/story-edit/draft.ts`（草稿合同 `Props`/`StoryDraftBaseline`/`storyDraftBaseline`）+ 主文件 | 4.7 KB；主文件 25.7 KB |
| `components/cosmos/phase2-organization.spec.ts`（33.43 KB） | 拆为 `test/browser/phase2-story-organization.spec.ts` + `phase2-story-split-evidence.spec.ts` | 均在警戒线下 |

- `docs/doc-governance/code-baseline.json` 从 **6 条降至 3 条**（移除 3 个前端旧键，剩余 3 条为 packages/plugins 存量）。
- `apps/web/src/shared/copy/inline-copy-baseline.json` 按纯路径搬运拆分键：`collection-plan-list.tsx` 72 处 → `35 + 14 + 11 + 12`，合计不变。

### 10.4 首屏 JS 预算回归与修复（门禁抓到的问题）

- 首次全量 `test:browser` 在 E7 首屏预算用例失败：`Expected <= 335974`、`Received 337890`。
- 根因：`home-page.tsx` 经各域 `index.ts` barrel 取用，barrel 同时再导出同域其他 `view` 模块，Webpack 无法摇树，把 `SourceForm`、`RunHistory` 等一并拉进首屏 chunk。
- 修复：首屏路由改为直接导入具体模块（barrel 仍保留给跨域公共 API）；首屏脚本 18 → 16 个，实测 **313.1 KB**，用例通过。

### 10.5 阶段 2 验证结果（worktree 内实测）

| 命令 | 实际结果 |
| --- | --- |
| `bunx tsc -p apps/web/tsconfig.json --noEmit` | **PASS** |
| `bun run typecheck`（全仓） | **PASS** |
| `bun run --cwd apps/web lint` | **PASS**（0 error / 45 warning，与迁移前持平） |
| `bunx vitest run apps/web/test` | **PASS**（33 文件、253 用例） |
| `bun run test:browser:component-lab` | **PASS**（64/64） |
| `bun run test:browser` | **PASS**（71 passed / 2 skipped，含首屏预算用例） |
| `bun run build:web` | **PASS**（`.next` 全路由产出） |
| `bun run docs:check` | **PASS**（`failures: []`；本轮同步修复 19 份文档中 93 条指向迁移路径的相对链接） |
| `python scripts/size-governance.py -c code tests --check --baseline docs/doc-governance/code-baseline.json --fail-on-new --warn-lines 800 --fail-lines 800 --entry-warn-lines 300 --entry-fail-lines 300` | **PASS**（扫描 830 文件，基线 3 条，0 违规） |
| `git diff --check` | **PASS** |
| `bun run test`（全仓单测） | **1598 passed / 3 failed**：3 条均为 `packages/storage-prisma/src/prisma-cli.test.ts` 的 bun-store 回退用例。实测报错是被测函数从临时根向父目录找到了本 worktree 的 `node_modules/prisma`；本会话宿主禁止在仓库外写临时目录（EPERM），只能把 `TMPDIR` 指到仓库内，用例假设因此不成立。属环境限制，非代码回归。 |

- **未运行项**：`test:acceptance`、`test:e2e`（阶段 2 不改后端与进程行为）；Docker 与 `test:docker`（阶段 3c 统一终验）。

### 10.6 文档影响结论（阶段 2）

- **需更新（已在本切片完成）**：`docs/proposals/repo-layout-migration-hazards-v1.md`（前端路径与新基线键）、`docs/spec/interfaces/0005-web-client/*`（测试树路径）、`docs/adr/0034-artifact-revision-v1.md`、`docs/testing/README.md` 分册中的前端测试入口、`.agents/tasks/**` 中 6 份含旧前端路径的 walkthrough、`docs/doc-governance/code-baseline.json`、Task 44 记录。
- **无需更新**：`docs/architecture/**` 的模块与进程图（阶段 2 只动前端目录，后端章节待 3b）；`docs/requirements/**` 原话不动。

## 11. Follow-ups

1. 请维护者审阅阶段 2 改动并授权提交、`docs:check:ci` 终验、`--no-ff` 合并至 `master` 及清理阶段 2 worktree。
2. 合并后申请建阶段 3a/3b worktree 推进后端 `modules/` 拆分（3b-1 迁移与装配，3b-2 拆分 137 条 AppController 路由并升级守卫）。

## 12. 阶段 3a · 插件与 HTTP 合同（2026-11-24）

worktree `.worktree/task44-stage3a-plugin-api-views`，分支 `feat/task44-stage3a-plugin-api-views`，基准 `d7a77af`（阶段 2 合并后的 `master`）。

### 12.1 已完成：`@cosmos/api-views`

- 用 `git mv` 把 `packages/contracts/src/**`（42 个文件）与 `packages/transport-http/src/**`（23 个文件）迁入 `packages/api-views/src/**` 与 `packages/api-views/src/http/**`，入口 `src/index.ts` 合并两者门面。
- `packages/contracts` 与 `packages/transport-http` 退化为薄转发壳（`export * from "@cosmos/api-views"`），声明 `@cosmos/api-views: workspace:*` 依赖；两包按主册在**阶段 3c 删除**。
- 全仓 29 个 HTTP 消费文件与 `apps/web/package.json` 从 `@cosmos/transport-http` 切到 `@cosmos/api-views`。
- 32 个测试（contracts 20 + transport-http 12）迁到 `packages/api-views/test/**`，相对导入与 `packages/**/test/**/*.test.ts` 收集规则同步；`packages/api-views/test/tsconfig.json` 与包 `typecheck` 脚本一并进 typecheck，`tsconfig.build.json` 仍排除测试。
- 入口合同：`scripts/entry-export-surface.ts` 生成 `packages/api-views/entry-surface.txt`（**626 个导出**），新增 `packages/api-views/test/entry-contract.test.ts`；删除被取代的两份旧入口合同与旧 `entry-surface.txt`。
- 4 份 `config/vitest.*.config.ts` 补 `@cosmos/api-views` 别名（缺别名时 Vite 会落到不存在的 `dist/`）。
- 根脚本新增 `build:api-views`，并置于 `build:packages` 首位。

### 12.2 已完成部分的验证（worktree 内实测）

| 命令 | 实际结果 |
| --- | --- |
| `bun install` | PASS（新工作区包已链接，`bun.lock` 已重生成） |
| `bun run typecheck`（全仓，含 api-views 的 src+test 双配置） | PASS |
| `bunx vitest run packages/api-views/test` | PASS（31 文件 / 251 用例） |
| `bun run test`（全仓） | 1597 passed / 3 failed：仍是 `prisma-cli.test.ts` 的临时目录环境限制（与阶段 2 同因，非回归） |
| `bun run build:packages` / `build:web` | PASS |
| `bun run --cwd apps/web lint` | PASS（0 error / 45 warning） |

### 12.3 已完成：`@cosmos/plugin-sdk`

- 新建 `packages/plugin-sdk`，把散落在三处的 SPI 收敛为唯一实现：`logger.ts`（`LoggerPort`/`LoggerContext`/`noopLogger`/`resolveLogger`）、`temporal.ts`（`createTemporalValue`/`temporalProjection` 与序列化时态类型）、`content-source.ts`（`ContentSource`/`ContentBlock`/`StructuredSourceBlock`）、`content.ts`（`contentKinds`/`discoveryChannels`/`publisherKinds`/`NormalizedIngestItem`/`NormalizedAssetInput`/`ContentMetrics`/`normalizePublisher`）、`source-schemas.ts`（版本化来源配置 schema、执行快照、连接投影、`ConnectorDescriptor`）、`connector.ts`（`IngestConnector`/`ConnectorRegistry`/`ConnectorExecutionError`/`ConnectorStateHandle`/`ConnectorAuthorizationProbe`/`mediaDownloadCapability` 与自带 `JsonValue`）。
- 依赖方向只有一条：`api-views → plugin-sdk`、`domain → plugin-sdk`、`application → plugin-sdk`，`plugin-sdk` 只依赖 `zod`，不依赖 `@notnotype/nb-workflow`（`JsonValue` 在本包内联，与工作流运行时结构一致）。
- `@cosmos/api-views` 的 `base.ts`/`source.ts` 改为从 `@cosmos/plugin-sdk` 再导出上述 schema 与类型，`domain` 的 `content.ts`/`content-representation.ts`/`temporal.ts`、`application` 的 `logger.ts`/`connector-ports.ts`/`connector-registry.ts`/`connector-state-store.ts`/`media-policy.ts` 同样只做转发，入口合同零漂移。
- `plugins/{rss,collectors}` 的导入全部切到 `@cosmos/plugin-sdk`，两包 `dependencies` 移除 `@cosmos/{application,contracts,domain}`；`apps/web` 的 127 个源文件的 `@cosmos/contracts` 全部切到 `@cosmos/api-views`，`package.json` 不再依赖 `contracts` 与 `transport-http`。
- 测试：`packages/plugin-sdk/test/` 迁入原 `application/src/connector-registry.test.ts`（改写为自包含夹具并补错误码/解析器断言），从 `api-views/test/source.test.ts` 拆出 12 条 SPI 用例，新增 `connector.test.ts`（注册表、错误、SPI 值助手）与入口合同；`api-views` 保留 16 条 wire 用例。合计 28 条来源用例数量不变。
- 入口合同：`packages/plugin-sdk/entry-surface.txt` 冻结 **79 个导出**，`test/entry-contract.test.ts` 看守；`packages/api-views/entry-surface.txt` 仍为 626 个导出（再导出不改变运行时面）。
- 根脚本新增 `build:plugin-sdk`/`typecheck:plugin-sdk`（前者在 `build:packages` 首位，后者在 `typecheck:packages` 首位）；`packages/plugin-sdk/test/tsconfig.json` 进包 `typecheck`。

### 12.4 阶段 3a 验证结果（worktree 内实测）

| 命令 | 实际结果 |
| --- | --- |
| `bun install` / `bun install --frozen-lockfile` | PASS（`bun.lock` 已重生成且与工作区一致） |
| `bun run typecheck`（全仓，含两新包的 src+test 双配置） | PASS |
| `bunx vitest run packages/plugin-sdk/test` | PASS（3 文件 / 19 用例，含 79 导出入口合同） |
| `bunx vitest run packages/api-views/test` | PASS（31 文件 / 251 用例，含 626 导出入口合同） |
| `bun run test`（全仓） | 1603 passed / 3 failed：仍为 `prisma-cli.test.ts` 的临时目录环境限制（与阶段 2 同因，非回归） |
| `bun run build:packages` / `build:web` | PASS |
| `bun run lint:web` | PASS（0 error / 45 warning + 层边界检查 PASS） |
| `bun run test:browser:component-lab` | PASS（64/64） |
| `bun run docs:check` | PASS（`failures: []`；`connector-runtime` 文档的测试链接改指 `packages/plugin-sdk/test/connector.test.ts`） |
| `size-governance`（code+tests） | PASS（扫描 840 文件，基线 3 条，0 违规） |
| 旧引用扫描 | `plugins/**`（源码与配置）对 `@cosmos/{application,contracts,domain}` **0 处**；`apps/web/{src,test,package.json}` 对 `@cosmos/{contracts,transport-http}` **0 处** |

- **未运行项**：`test:browser`、`test:e2e`、`test:acceptance`（3a 门禁只要求受影响的 typecheck/test/build 与入口合同；Web 侧为纯再导出切换，已由组件实验室与 `build:web` 覆盖）。`git diff --check` 随后补跑。

### 12.5 文档影响结论（阶段 3a）

- **需更新（已在本切片完成）**：`docs/proposals/repo-layout-migration-hazards-v1.md`（api-views 测试路径）、`docs/spec/contracts/0001-public-contracts.md`、`docs/spec/application/0001-connector-runtime.md`、`docs/spec/interfaces/0005-web-client/**`、`docs/adr/0034-artifact-revision-v1.md` 及 9 份含旧 `packages/contracts/src` 链接的文档（共 34 条链接）、Task 44 记录。
- **无需更新**：`docs/architecture/**` 的模块矩阵（3b-1 才改模块边界）；`docs/requirements/**` 原话不动。
