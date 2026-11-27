---
range: 前端文案与配置、脚本、文档检查、CI、测试收集及 HTTP 校验
tags: [仓库重构, 迁移风险]
sealed_at: —
tokens: 4650
parent: repo-layout-restructure-v1.md
---

# 仓库目录重构 · 迁移风险 v1

> 状态：**accepted（主方案分册）**。2026-11-22 由维护者确认分册与迁移边界；2026-11-23 补充重写与复用约束，并对齐主册 §9 统一门禁总表与 D30–D33 口径，实施尚未开始。
> 父册为[仓库目录重构主册](repo-layout-restructure-v1.md)。后端模块和进程合同见[后端合同](repo-layout-backend-contract-v1.md)。

按阶段检查容易静默失效的路径和门禁。每次移动和它的调用方、文档链接、CI 收集规则一起交付。回滚时同步还原这些引用与当期基线。复用的代码和重写的代码过同一套行为测试与验收，不因重写降低证据要求。

## 1. 阶段 2 · 内联文案基线

[内联文案基线](../../apps/web/src/shared/copy/inline-copy-baseline.json)当前有 **43 个路径键**。键对应产品源码文件，值为仍未迁入文案模块的命中数。[文案测试](../../apps/web/test/shared/copy/messages.test.ts)双向严格比对。扫描结果有新文件或命中数超额会失败。基线中的文件已无命中或命中数已下降也会失败，要求删除或下调登记项。

- 先保存旧路径、命中数和目标路径映射。纯改路径时等量改键，旧键移除，值和合计保持一致。一个源文件拆为多个文件时按搬运的文本逐项对照，登记分摊结果，防止借拆分放宽总量。若因 D29 MVVM 重写合并或重构组件导致无法按旧文件逐行分摊，须在 PR 登记新旧文件映射，保证新基线总命中数不高于原总数且全仓扫描无新增未登记内联文案。阶段 2 只有明确迁入 `messages` 的命中可扣减，产品内联文案计数只减不增。
- 搬扫描器到 `apps/web/src/shared/copy/` 时，将 `SOURCE_ROOT` 显式定位到 Web 工作区的 `src/`。从 `import.meta.url` 所在目录向上找到 Web 包根，再拼接具名的 `src`，或使用调用端明确传入的源码根。CLI 与测试共用同一锚点，避免继续依赖固定 `..` 深度或调用者的工作目录。[扫描器](../../apps/web/src/shared/copy/scan.ts)
- `SKIPPED_DIRECTORIES` 将 `component-lab` 换成 `lab`，保留 `copy`。沿用对 `messages` 各分册直接遍历的禁用词断言，覆盖扫描器跳过的集中词典及纯拉丁词。移动后从仓库根和 Web 工作区核对扫描覆盖，至少确认原 `home` 和组件迁入的 feature 都被扫描，实验室夹具仍被排除。

## 2. 阶段 2 · Web 配置与代码基线

| 事项 | 同阶段处理 |
| --- | --- |
| Shadcn 别名 | `components` 从 `@/components` 变为共享组件基址 `@/shared`，`ui` 改 `@/shared/ui`，`utils` 改 `@/shared/utils` 的实际 `cn` 入口。`lib` 和 `hooks` 改到真实的共享职责目录。阶段 0 清点 CLI 注册表输出及引用，只有确有跨域基础 Hook 时才配置共享 Hook 落点，业务 Hook 归本域 `viewmodel/`。验收时核对生成的 import、根 `@/*`、CSS 和实际文件。[现配置](../../apps/web/components.json) |
| Theme | 现有四个文件一起清点。`theme-bootstrap.ts`、`theme-provider.tsx`、`theme.ts` 进入 `apps/web/src/shared/theme/`，`theme.test.ts` 进入 `apps/web/test/shared/theme/`。更新 shell/provider 和启动脚本引用，保持首屏主题初始化。 |
| ESLint | ESLint 9 Flat Config 自顶层按 `files` 配置独立项，分别匹配 `features/*/view/**` 与 `features/*/viewmodel/**`，以 `no-restricted-imports` 阻断越层引用。Flat Config 不用 `overrides`。用文件检查补域入口和页文件行数。 |
| 视图限制例外 | `shared/shell/` 和 `lab/` 均豁免针对 feature View 的文件匹配。Shell 承担框架和布局接线，产品取数仍走 Model。Lab 可连实验室夹具和场景，产品 feature 不能反向依赖 Lab。 |
| Next.js 钩子 | `apps/web/src/instrumentation.ts` 原地保留，验证 `register` 和 `onRequestError` 仍从原入口加载。 |
| 旧目录清零与人工审查 | 阶段 2 清零 `apps/web/src/app/home/`、`apps/web/src/app/(shell)/home/` 与 `apps/web/src/lib/`（分别归入 `shared/model`、`shared/utils`、`features/board`、对应域 `viewmodel` 或 `features/story/model`）；PR 人工审查须确认 `features/*/model/**` 不引入 `react`、JSX 或 DOM 状态。 |
| 浏览器 E2E 验收（D31） | 阶段 2 必跑 `bun run test:browser` 并衔接[浏览器验收分桶清单](../testing/browser-acceptance-triage.md)（13 条必须保留、15 条行为契约保留，优先保留 `data-*` 钩子；5 条外观用例随 UI 调整但不丢持久化等行为）。遇[已知不稳定用例](../testing/known-unstable-cases.md)须保存并分析 trace 归因，严禁靠删断言或降级用例过关。 |

先拆分现有基线文件，再迁路径。前端的 `apps/web/src/component-lab/product-fixtures.tsx`、`apps/web/src/components/cosmos/collection-plan-list.tsx`、`e2e/browser/phase2-organization.spec.ts` 在阶段 2 处理。后端的 `packages/storage-prisma/src/repository/sources.ts` 在 3b-1 迁移前处理。同 PR 核对[代码基线](../doc-governance/code-baseline.json)的旧键被移除，且新路径未产生超标项。

## 3. 脚本入口与 Task 39

`scripts/` 保留现有根脚本 `dev.ts`、`dev-service.ts`、`dev-env.ts`、`dev-port.ts`、`prisma.ts`、`check-documentation.ts`、`test-artifacts.ts`、`entry-export-surface.ts`、`smoke-node.ps1` 和 `size-governance.py`。目录组织沿用 `acceptance/`、`e2e/`、`documentation-check/`，新增静态检查放 `scripts/ci/`。体积脚本通过自身位置定位仓库，移动会改变默认扫描根：验收应核对根路径和扫描文件数。[体积脚本](../../scripts/size-governance.py)

3b-1 在原处更新根脚本的工作区、入口和 Prisma 路径。`scripts/e2e/rss-fixture-server.ts` 改读 `apps/backend/test/fixtures/rss/`，进程、浏览器、Docker 脚本同步改对应启动和资源路径。阶段 0 清点旧 `dist`、工作区包、PowerShell 和 Docker 内的引用。验收应使用干净的构建目录，避免历史产物让旧路径误过。

### Task 39 可执行资产

3b-1 将 `.agents/tasks/39-pi-ai-adapter/` 的 `connection-smoke.ts`、`connection-smoke-v2.ts`、`connection-smoke-harness.ts`、`connection-smoke.test.ts`、`product-flow-acceptance.test.ts` 移至 `scripts/acceptance/pi-ai-adapter/`。随迁更新旧包导入、schema 和产物路径，并保持验收隔离。五个现有 harness 引用点是 `scripts/acceptance/` 下的 `story-agent-generation.ts`、`story-agent-acceptance.ts`、`story-agent-runner.ts`、`story-body-acceptance.ts`、`story-body-runner.ts`。

`.agents` 中保留 Task 的 README、walkthrough 和历史资料。D15 允许更新历史链接目标并迁出可执行代码与测试，文档正文保持原样。验收配置确认新目录中的两条测试都被实际收集，并保留其余 Task 现有验收覆盖。[Task 39 入口](../../.agents/tasks/39-pi-ai-adapter/README.md)、[现验收配置](../../config/vitest.acceptance.config.ts)

## 4. 阶段 1 · 项目状态与文档检查

阶段 0 建旧路径 → 新路径 → 修复状态清单，覆盖根状态入口、`docs/`、`docs/Phase-2-UNDO.md` 以及 `.agents` 链接和分册 `parent`。原盘点有约 300 处文档链接变更（按全仓被跟踪 Markdown 的相对链接实测约 327 条指向将移动的路径）、约 292 处文档内包路径引用，实际交付按清单逐项关闭。同 PR 搬状态主文档与历史册：`PROJECT-STATUS/` 的 88 条相对链接中 45 条现已断、37 条会因目录下移两层而断，11 个 `parent` 随目录归属改写；`docs/Phase-2-UNDO.md` 与目录一起迁入 `docs/history/`，另改它的 1 个 `parent` 和 2 条 `../PROJECT-STATUS.md` 链接，目录内 4 条 `Phase-2-UNDO/history-*.md` 链接保持原相对位置。合计 12 个 `parent`。根文档导航、`docs/README.md` 的入口和现有文档索引跟着更新。

- `scripts/documentation-check/governance.ts` 将写死的 `PROJECT-STATUS.md` 提示改为状态新路径，核对根 README 的链接以及提交 SHA 仍只进状态文档。[当前治理检查](../../scripts/documentation-check/governance.ts)
- `scripts/documentation-check/metadata.ts` 的 `correspondingMain()` 目前向上找与目录同名的 `.md`。迁到 `docs/status/README.md` 后，应让 `docs/status/history/` 的分册专门归属该入口。检查 `README.md`/`ERRATA.md` 的特判，将状态 README 作为合法父文档。保留原有的索引豁免，避免将其他 README 当成分册。[当前分册检查](../../scripts/documentation-check/metadata.ts)
- `docs/adr/0034-artifact-revision-v1.md` 的 10 条源码链接随阶段 0 链接清单改写到新路径；ADR-0002、0005、0016、0019、0026、0027 的叙述性历史路径保留，不批量重写。
- 补单测覆盖新的有效父路径、陈旧父路径失败、历史断链失败、状态 README 通过、其他已存规则继续有效。使用 `docs:check` 及 CI 模式确认搬入检查范围后历史链接和元数据全绿。
- `CONTEXT.md` 拆分时补 `range`、`sealed_at`、`tags`、`tokens`、`parent`，旧文档基线随迁移移除。文档树保留 `docs/api/`。最终用 `size-governance.py --map` 刷新仓库地图。

## 5. 测试配置与逐层计数

阶段 0 为每层分别记录发现命令、配置、匹配到的文件列表及数量、旧新路径映射。297 是全仓跟踪测试文件的历史盘点，不能代替各运行器的实际收集结果。

| 测试层 | 现有命令 | 迁移后收集目标 |
| --- | --- | --- |
| unit | `bun run test` | 各应用、包、插件的 `test/`，加脚本现有快测。排除 property、e2e、acceptance。 |
| property | `bun run test:property` | 各工作区实际迁移后的 `*.property.test.ts`。删除空的 `test/properties/` 模式。 |
| e2e | `bun run test:e2e` | `apps/backend/test/e2e/`，继续启动独立 API 和 Worker。 |
| browser | `bun run test:browser` | `apps/web/test/browser/` 的 `.spec.ts`。 |
| component-lab | `bun run test:browser:component-lab` | `apps/web/test/lab/` 的 `.spec.ts`。实验室单测跟 unit 的 `.test.ts` 规则。 |
| acceptance | `bun run test:acceptance` | `scripts/acceptance/`（含 Task 39 新目录）与仍适用的历史 Task 验收测试。 |

阶段 1 只移动四份 Vitest 和两份 Playwright 配置，保持当期测试目录。Vitest 显式解析仓库根和 `@/`、`@cosmos/<包>` 别名，根保留默认配置的薄转发。Playwright 两份配置的 `testDir` 相对 `config/`，每个 `webServer` 对象用 `cwd: ".."` 把脚本工作目录锚回仓库根。阶段 2 把 `testDir` 切为 `../apps/web/test/browser` 与 `../apps/web/test/lab`，两份都设 `testMatch: "**/*.spec.ts"`。

后端和包测试依各自阶段迁入新树。[后端测试落点](repo-layout-backend-contract-v1.md#6-包测试和导出面迁移)。先核对目标已有文件，再切相应 include 或暂同时收集旧、新目录。每阶段用各运行器收集结果和阶段 0 机器可读清单做差集，检查没有孤儿或重复。按 D30，单元测试允许因重写增减文件数，但 PR 必须附“旧测试能力 → 新测试落点”映射表；进程 E2E、浏览器 E2E 与验收层契约覆盖不得减少，新增、拆分与跨层映射各自登记并评审。`test:file` 列为可选辅助命令，不阻塞收口。Web 测试如果被 Next 生产编译拖入，单列测试 tsconfig，保留测试类型检查。

## 6. CI 门禁挂载

阶段 2 的 MVVM 依赖限制进 `lint:web`，跨域入口和 page 行数检查同样由 Quality 自动调用。3b-1 把三项后端检查放 `scripts/ci/`，在 [.github/workflows/ci.yml 的 `quality` job](../../.github/workflows/ci.yml#L55-L74)接到 `typecheck` 之后，作为实际运行的阻断步骤。源码图检查在依赖安装后执行。若另需检查构建后的解析路径，安排在 `build` 后。

| 新检查 | 阻断什么 |
| --- | --- |
| `check-module-boundaries.ts` | 跨模块深引用、依赖环及 Controller 直连 adapter；3b-1 只登记临时 `AppController` 所需的最小例外，3b-2 移除例外。 |
| `check-shared.ts` | `shared/primitives` 新增项没有两个真实业务模块消费者。HTTP 与存储基础设施按各自职责审查。 |
| `check-entry-closure.ts` | API 入口完整依赖链引入 Worker 执行代码或插件。 |

每个检查在 3b-1 必须用返回非零的最小反例证明 CI 会真实拦截。Docs job 继续跑 `docs:check:ci` 与体积门禁。路径改动同步至 Quality、Acceptance、Node process E2E、Browser E2E 与 Windows Node smoke 全部 6 个 CI job，阶段收口以[主册 §9 与 §9.1](repo-layout-restructure-v1.md#9-分阶段实施与统一门禁总表)为准。[现 CI](../../.github/workflows/ci.yml)

## 7. 3b-2 · 把 Zod 接入 Nest，请求字段以 api-views 为准

`api-views` 的 Zod schema 是 HTTP 字段、转换与校验规则的唯一来源。普通 JSON 路由使用参数级 Nest Pipe。控制器以 `@Body(new SchemaPipe(existingCommandSchema))` 绑定 schema，Pipe 执行 `safeParse`，成功后把解析结果交给 application，失败按该路由现有的状态码与错误信封返回。Query、Param 同理复用已有 schema。模块 `dto/` 只放适配和已有 schema 的引用。[现有 Story 校验](../../apps/backend/src/modules/content/controller/content.controller.ts)

需要先校验权限、请求头或字节数的路由继续走显式 body parser，如模型配置写接口由入口在 `app.init` 之前注册解析策略，普通 JSON/urlencoded parser 跳过特定 method + path。已有安全路径完成头部与体积检查后再解码 JSON、调用同一 Zod schema。迁移时逐条核对 parser 所用路径与路由基线，保留 Hook 的认证、幂等和模型配置的校验顺序。[现有 body parser](../../apps/backend/src/shared/http/model-configuration-body-parser.ts)

测试用合法、非法和未知字段输入核对老行为，加上需要独立保护的过大请求、错误信封、状态码和权限拒绝。响应始终使用 `api-views` 的既有视图，不另建一套同字段的 Nest DTO。路由守卫负责 method + path，行为测试负责这些字段与防护。
