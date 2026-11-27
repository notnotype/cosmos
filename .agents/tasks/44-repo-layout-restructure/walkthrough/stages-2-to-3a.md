---
range: 阶段 2 前端 MVVM 与阶段 3a 插件与 HTTP 合同（2026-11-24）
tags: [task-44, stage-2, stage-3a, history]
sealed_at: 2026-11-25
tokens: 4200
parent: ../walkthrough.md
---

# Task 44 历史记录：阶段 2 与阶段 3a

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
