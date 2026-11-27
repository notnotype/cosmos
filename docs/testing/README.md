# 测试入口与验收边界

本文是 Cosmos 测试层级、fixture、验收、临时数据和验证证据合同的真相源。当前默认门禁离线、可重复，不读取用户真实 `.cosmos` 数据，也不要求 Docker、公网来源或 OpenCLI；具体某次运行结果和未运行项只在对应 Task 与 [`docs/status/README.md`](../status/README.md) 记录。

维护者先按分层入口选命令，再按主题读分册。测试只用隔离库与文件根，进程使用动态端口并在结束时清理。各册继承离线、隔离和证据边界；可选验收须遵守册内前置与逐次授权。未来有效规则变化由入口指向新增或替代册；封口册仅保历史证据，勘误记于入口。

| 分册 | 用途与读者 | 标签 | 大小 / token | 封口状态 |
| --- | --- | --- | --- | --- |
| [测试层与浏览器合同](README/01-layers-browser-contracts.md) | 测试、迁移、性能、浏览器与CI维护者；含文档门禁和隔离 | testing/browser/component-lab/migration/performance/ci | 8991B / 2948 | 封口 2026-11-02 |
| [Story 与 Entry](README/02-story-entry-anchors.md) | 核对版本、证据、拆分、状态迁移与用户真相保护 | testing/story/entry/evidence/user-truth | 8889B / 2790 | 封口 2026-11-02 |
| [组织与看板](README/03-organization-board-anchors.md) | 核对Topic、Entity、组织、看板与搜索 | testing/topic/entity/organization/board/search | 8856B / 2806 | 封口 2026-11-02 |
| [媒体策略](README/04-media-policy-anchors.md) | 核对来源策略、重试与保留期清理 | testing/media/retry/retention | 2791B / 873 | 封口 2026-11-02 |
| [可选验收](README/05-optional-acceptance.md) | 准备Docker、真实来源或受控Story Agent验收 | testing/acceptance/docker/real-source/story-agent | 6081B / 1982 | 封口 2026-11-02 |

## 分层入口

| 层级          | 命令                                                                         | 当前覆盖                                                                                                       |
| ------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 单元          | `bun run test`                                                               | 各应用/包平行 `test/` 目录的行为单元测试（配置位于 `config/vitest.config.ts`，根 `vitest.config.ts` 薄转发）；默认排除 `*.property.test.ts` 与验收层 |
| 属性          | `bun run test:property`                                                      | 独立收集 `test/` 树下的 `*.property.test.ts`（配置 `config/vitest.property.config.ts`），覆盖幂等、租约 fencing 和 Worker recovery priority |
| 类型/数据库   | `bun run typecheck`、`bun run db:validate`、`bun run db:generate`            | 全仓 TypeScript（含 `apps/web/test` 与 `apps/backend/test`）、`apps/backend/prisma/schema.prisma` 与 Prisma Client |
| 构建          | `bun run build`                                                              | `packages/*`、`plugins/*`、`apps/backend`（API/Worker 双入口）、`apps/web` 生产产物 |
| Node 进程 E2E | `bun run test:e2e`                                                           | 构建后的真实 API/Worker（`apps/backend/dist/entries/{api,worker}.js`）、隔离 SQLite、HTTP、SSE、结构化日志；配置 `config/vitest.e2e.config.ts` |
| 浏览器 E2E    | `bun run test:browser`、`bun run test:browser:component-lab` | 真实 Next/API/Worker Stack 产品流与组件实验室验收（`apps/web/test/browser/*.spec.ts`，配置位于 `config/playwright*.config.ts`，仅匹配 `.spec.ts`） |
| 验收 | `bun run test:acceptance` | `scripts/acceptance` 下的构建型/真实进程验收（配置 `config/vitest.acceptance.config.ts`）；串行执行，干净检出会先运行 `bun run build:backend` |
| Windows smoke | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-node.ps1` | Windows Node API/Worker、迁移、受控 HTTP RSS、Feed/Search/Story、SSE、requestId 和脱敏日志                    |

## 夹具与临时根

- 仓储层夹具用 schema 模板库：[schema-template.ts](../../apps/backend/src/shared/storage/schema-template.ts) 提供 `materializeDatabase`；两份 `withRepository`（[index.fixtures.ts](../../apps/backend/test/fixtures/storage-index.fixtures.ts)、[workflow-ingest.fixtures.ts](../../apps/backend/test/worker/workflow-ingest.fixtures.ts)）现在都按**测试文件**只部署一次 schema（当前 45 个迁移），每条用例只拷贝部署好的模板库（约 4 毫秒），模板在 `afterAll` 删除。改造前每条仓储用例 8.2~9.9 秒。本机全量用例累计耗时 2524.06s→1287.88s（改造前后各取一轮空闲机器运行，collect 均约 100~105 秒）。`withTestDatabase.deploy` 仍逐用例分步部署（升级/迁移用例要先部署旧 schema，语义没变）。
- 用例级 `testTimeout` 覆盖不得低于 [vitest.config.ts](../../vitest.config.ts) 的全局 60 秒；若「产品必须在 X 秒内完成」本身是合同，写成产品断言，不要用超时预算表达。复发形态与裁定见 [known-unstable-cases.md](known-unstable-cases.md) 第 7、9 条。
- Story 验收夹具 [story-agent-isolation.ts](../../scripts/acceptance/story-agent-isolation.ts) 读冻结 schema 快照 commit，需要完整 git 历史：CI 的 Quality job 用 `fetch-depth: 0`；浅克隆会得到可执行错误，按提示 `git fetch --unshallow`。
- [test-artifacts.ts](../../scripts/test-artifacts.ts) 回收 `.agent/tmp` 下刻意保留的测试根：默认只报告，`--apply` 才删除，`--days=N` 默认 7 天。日常用 `bun run test:clean`；跑完 `test:e2e` 或 `test:acceptance` 这类大批量验证后跑一次，单轮就会留下上百个隔离根。
- 正文 Story 验收（[story-body-runner.test.ts](../../scripts/acceptance/story-body-runner.test.ts)）跑的是构建后的后端 API：干净 checkout 上 `apps/backend/dist/entries/api.js` 不存在，文件会在 `beforeAll` 按 `bun run build:backend` 构建一次（与验收 CLI 同款命令）；本地已有旧 `dist` 时不会重建，改了后端或共享包源码要先自己 `bun run build:backend`。
- 原生模型锁矩阵（[model-configuration-lock.test.ts](../../apps/backend/test/modules/provider/model-configuration-lock.test.ts)）先探测 bun 子进程能否完成一次锁握手；探测失败时跳过 bun 参与的组合，并把探针的子进程输出打到控制台，Node↔Node 组合照常执行。2026-11-17 的 Linux CI 上三组 bun 组合都停在初次握手（原因未定位）；跳过不是通过，换平台仍需重跑确认。

## 证据边界

测试通过只证明对应层的可观察合同：单元测试不替代进程 E2E，Node E2E 不替代浏览器验收，浏览器验收不替代 Docker 或真实来源。受控 RSS、SSE 消费和结构化日志是当前 Cosmos 的可复现测试边界；当前哪些层级已通过或未运行，以 [`docs/status/README.md`](../status/README.md) 为准。本文不引入 Agent/LLM replay。**会「同一条用例既过又挂」的情况登记在 [`known-unstable-cases.md`](known-unstable-cases.md)**：报出某层绿灯前先看那里，已登记的不稳定用例不要用重跑结案。浏览器验收 33 条用例按「断言到底在查什么」分成产品契约 / UI 机制 / 外观三桶，见 [`browser-acceptance-triage.md`](browser-acceptance-triage.md)——**重做 UI 之前先看它**，避免把产品契约断言连同界面形状一起丢掉。

## Task 42 Story 成本浏览器验收

[Story 生成用例](../../apps/web/test/browser/story-agent-generation.spec.ts)与[默认模型设置用例](../../apps/web/test/browser/default-model-settings.spec.ts)运行隔离数据库、真实浏览器/API/Worker；模型响应由 Worker 内仅匹配 `story-agent.e2e.invalid` 的 HTTP fixture 提供，并断言合成 key/body，不向真实 Provider 外呼。费用按 usage 与调用时配置价格计算，不是服务商账单；覆盖 completed 且候选身份匹配才投影 generation 费用、持久候选显示、刷新恢复及改价不重算。离线探测以 Node 替代 OpenCLI，验证合成执行失败后的 `lastError`/`lastCheckedAt` 写回与 UI 一致；不访问 BrowserBridge 或真实账号，不证明登录成功，也不归因为版本校验失败。最终运行结果与未验证项只记于 [Task 42](../../.agents/tasks/42-default-model-ui-api/README.md)和[项目状态](../status/README.md)，本文不宣称本轮已通过。

## 勘误

[测试层与浏览器合同](README/01-layers-browser-contracts.md)“文档治理”与“CI 分层”节中“不校验标题锚点”“空白仅由 diff 检查”“文档命令在质量 job”的表述仅保留为封口历史，不再代表当前门禁。现有增量锚点、分册元数据、新增 Markdown 空白、快照/基线及独立 docs job 的唯一当前合同见[文档治理入口](../doc-governance/README.md#文档检查当前合同)；检查通过仍不能证明架构真实性或替代其它验收层。
