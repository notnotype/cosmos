# Proposal：仓库目录重构 v1

> 状态：**accepted**。**实施尚未开始**，开工须等维护者另行通知。
> 日期：2026-11-20 初版，2026-11-22 审核修订、分册拍板与二次校对，2026-11-23 补充重写定位、终态完成标准与统一阶段门禁。
> 需求依据：[维护者原话与后续拍板](../requirements/0003-repo-layout-restructure.md)。主册已压缩到健康区，不再登记体积豁免。

## 分册

- 本册保留重构理由、目标目录、阶段顺序和决策记录。
- [后端合同](repo-layout-backend-contract-v1.md)规定 API 与 Worker 如何装配、模块与数据归谁、事务如何提交，以及 AppController 拆分、后端测试迁移和 3b 的交付边界。
- [迁移风险](repo-layout-migration-hazards-v1.md)说明前端文案基线、脚本与 Task 39、文档检查、CI 挂载、逐层测试计数和 HTTP 校验如何衔接。

## 1. 问题

Cosmos 是 Bun workspaces 单仓库，包含 Next.js Web、NestJS API、Node Worker 和 Prisma/SQLite。目录主要按技术层平铺，寻找一个功能的入口、业务规则和测试要在多个位置来回翻。

| 现象 | 已有盘点 |
| --- | --- |
| 测试和产品代码混排 | 跟踪的 `*.test.*` / `*.spec.*` 共 297 个。`packages/storage-prisma/src` 顶层 106 个文件中有 76 个测试，`packages/application/src` 顶层 106 个文件中有 37 个测试。 |
| 首页目录承担全站职责 | `apps/web/src/app/home/page-runtime.ts` 有 27 个文件引用，21 个来自 `home` 之外。 |
| 后端按技术拆包，业务没有明确归属 | API 和 Worker 分头装配，改一个用例通常跨应用、用例和持久化包。8 个生产控制器目前只挂在 2 个 Nest 模块中。 |
| 测试入口分散 | 快测与源码同目录，进程和浏览器 E2E 同在根 `e2e/`，验收还分布于 `scripts/acceptance/` 和历史 Task。 |
| 仓库入口和工作材料混排 | 根目录跟踪口径 36 项，文件系统口径 45 项。项目状态、历史册与工作台需要明确位置。 |

## 2. 目标与非目标

- **按重写处理（D29/D33）**：目录、模块边界、装配和测试组织重新设计，优先复用已有业务代码与逻辑；复用代价更高或阻碍目标边界时允许并应当重写。单文件拆分、归位与边界适配可直接重写并在 PR 说明理由；整域交互或整模块业务规则重写须开工前在阶段方案中经维护者确认范围。
- 目录按业务能力组织，读者可从业务域定位界面、用例/规则与对应镜像测试。
- Web 采用 MVVM；后端保留 NestJS，将 API 与 Worker 合并进单一应用并保持双进程运行；三个共享包仅承载 HTTP 合同与客户端、插件合同、日志。
- 根目录保留工具和协作入口；文档按当前合同、工作台和历史划分。
- 重构后保持 UI 行为、公开 API 路由与字段、SQLite schema 与历史迁移、权限及进程故障边界；**业务功能可用**底线见 §9.1 与 D32，测试保底口径见 §6 与 D30。
- 本轮交付限方案和需求决策记录。后续实施才更新稳定文档、代码及部署资产。

## 3. 目标结构总览

```text
cosmos/
├─ package.json  bun.lock  bunfig.toml  tsconfig.base.json  tsconfig.node.json
├─ README.md  AGENTS.md  CONTRIBUTING.md  LICENSE  .docs-size-exemptions.yml
├─ vitest.config.ts             薄转发入口，供 bunx vitest 与编辑器发现
├─ apps/
│  ├─ web/{src,test}/             前端 MVVM
│  └─ backend/
│     ├─ src/{entries,composition,modules,shared,worker}/
│     ├─ test/
│     ├─ prisma/                 schema 与历史迁移
│     └─ package.json            一个应用、两个运行入口
├─ packages/{api-views,plugin-sdk,logging}/
├─ plugins/                     RSS、collectors 等可信本地扩展
├─ config/                      Vitest 与 Playwright 配置
├─ scripts/                     根脚本 + acceptance/、e2e/、documentation-check/、ci/
├─ docs/                        见 §7
└─ docker/  .github/  .agents/
```

工作区依赖按单向关系维护。

```text
apps/web     -> api-views, logging
apps/backend -> api-views, plugin-sdk, logging
apps/backend -> plugins                          # Worker only
plugins      -> plugin-sdk, logging              # collectors 可依赖 rss
api-views    -> plugin-sdk
plugin-sdk, logging -> 无其他工作区包依赖
```

`api-views` 接收 `contracts` 与 `transport-http` 的 HTTP 形状和客户端。`plugin-sdk` 保留插件对接接口与共用值类型。六个并入后端的旧包是 `application`、`domain`、`storage-prisma`、`blob-store`、`agent-pi-ai` 和 `worker-admin`。阶段 3c 清理剩余旧工作区包，准确删除清单由阶段 0 锁定。

### 3.1 根目录去向

| 现在 | 目标 | 理由 |
| --- | --- | --- |
| 包清单、锁文件、Bun 配置、根 `tsconfig`、豁免清单 | 原地 | 保留包管理、继承链和扫描锚点。 |
| 四份 Vitest 配置、两份 Playwright 配置 | `config/`，根新增 `vitest.config.ts` 薄转发 | 保留直接运行和编辑器识别。 |
| `PROJECT-STATUS.md`、`PROJECT-STATUS/` | `docs/status/README.md`、`docs/status/history/` | 当前状态与历史分区，同 PR 清理已知的 45 条历史断链、37 条因目录下移需改写的有效链接与 12 个 `parent`。 |
| `CONTEXT.md` | 先拆分，再进 `docs/workbench/` | 拆分后每册进入健康区。 |
| `apps/api/`、`apps/worker/` | `apps/backend/` | 统一业务模块、构建和测试入口。 |
| `e2e/`、`fixtures/rss/` | 浏览器与实验室 spec 进 `apps/web/test/{browser,lab}/`，进程 E2E 进 `apps/backend/test/e2e/`，RSS 夹具进 `apps/backend/test/fixtures/rss/` | 测试及其输入跟随被测对象。 |
| `scripts/` 根脚本 | 原地保留，新增静态检查放 `scripts/ci/` | 保留调用入口和体积脚本的扫描根。 |
| `coverage/`、`test-results/`、`.agent/`、`.cosmos/` | 原地保留 | 本地忽略产物。 |

原方案估算根目录按跟踪口径由 36（24 文件、12 目录）降至约 27，文件系统口径由 45 降至约 36。阶段 0 锁定根目录“允许保留条目白名单”（区分跟踪口径与本地忽略项），收口按白名单逐项核对，不以估算数替代验收。

## 4. 前端 MVVM

MVVM 将界面（View）、界面状态与用户动作（ViewModel）、取数与数据转换（Model）分开。全站 HTTP 客户端离开 `home`，业务逻辑各回所属功能域。

```text
apps/web/src/
├─ instrumentation.ts                保持 Next.js 识别的位置
├─ app/                              路由、布局、全局样式与参数转交
├─ features/
│  └─ <域>/{view,viewmodel,model}/     域间调用经该域的 index.ts
├─ shared/{model,ui,shell,copy,theme,utils}/
└─ lab/                              开发态组件实验室
```

| 路由 | 所属 |
| --- | --- |
| `/`、`/library`、`/stories/:id` | `board`、`library`、`story` |
| `/topics`、`/topics/:id`；`/entities`、`/entities/:id` | `topics`、`entities` |
| `/organize`、`/automation`、`/models` | 同名域 |
| `/settings`、`/system`；`/dev/components` | `system`；`lab` |

`automation` 继续按来源、计划、连接、运行细分，`models` 按供应商、目录、价格细分。共享客户端和通用数据转换进 `shared/model/`。`shared/utils/` 只收 `cn` 一类前端无业务工具。原 `components/cosmos/` 随业务归入对应层；`app/home/` 与 `app/(shell)/home/` 在阶段 2 清零（客户端与桥接进 `shared/model/`，看板工具栏与写保护进 `board/`，各域 workspace hook 进对应域 `viewmodel/`）；`apps/web/src/lib/` 拆分清零（通用无业务工具进 `shared/utils/`，请求/数据辅助进 `shared/model/`，Story 业务辅助进 `features/story/model/`）。

1. View 用本域 ViewModel 和共享 UI、文案。HTTP 调用和业务判断留给对应层。
2. ViewModel 依赖本域 Model、共享 Model 与必要的共享类型，避免引用其他域的 View。域间依赖只经过对方 `index.ts` 的公开面。
3. Model 负责取数和数据转换，React 状态与 JSX 由上层持有。阶段 2 PR 审查必查 `features/*/model/**` 不引入 `react`、JSX 或 DOM 状态并登记结论。
4. `app/` 下 `page.tsx` 最多 40 行，负责选择页面和传递参数。View、ViewModel 的依赖限制、跨域引用和页文件行数由自动检查覆盖。Flat Config 和例外见迁移风险分册。

## 5. 后端边界

模块化单体是把业务放进一个应用，同时为每个业务能力划出清晰边界。六边形按 HTTP 入口、用例、领域规则、接口（端口）与数据库或外部服务的实现（适配器）分工。JSON API 沿用 Nest 的 Module、Controller 和 Provider，独立的全局 MVC `models/` 会再次按技术层打散业务。API 和 Worker 分入口、分进程、同镜像，Worker 停机时 API 仍可读取已保存内容。模块归属、装配、事务和路由分拆的施工合同见[后端合同](repo-layout-backend-contract-v1.md)。

## 6. 测试位置与验收口径

- 应用、共享包和插件的测试放各自的 `test/`，与 `src/` 平行，业务测试按源码子路径镜像。例如 Board 的 ViewModel 测试进 `apps/web/test/features/board/viewmodel/`。
- API + Worker + DB 的进程 E2E 进 `apps/backend/test/e2e/`，RSS 夹具进 `apps/backend/test/fixtures/rss/`。Web 浏览器验收、组件实验室、Playwright 辅助件分别进 `apps/web/test/browser/`、`apps/web/test/lab/`、`apps/web/test/support/`。
- 仓库级验收归 `scripts/acceptance/`，Task 39 可执行资产按 D15 随迁。阶段 0 产出机器可读的逐层发现清单，每步先迁文件再切收集范围。测试覆盖按 D30 保底（单测允许随重写增减文件数，PR 附能力映射表；E2E 与验收覆盖不降）。
- 阶段 2 前端重写衔接[浏览器验收分桶清单](../testing/browser-acceptance-triage.md)与[已知不稳定用例](../testing/known-unstable-cases.md)（D31，保留产品契约与 `data-*` 钩子，抖动须读 trace，严禁删断言）。
- Vitest 快测、属性、进程 E2E 和验收各自收集；Playwright 仅匹配 `.spec.ts`。保留现有命令名和证据边界，`test:file` 列为可选效率命令、不阻塞收口。细节见[迁移风险](repo-layout-migration-hazards-v1.md)与[测试入口](../testing/README.md)。

## 7. 文档分区

```text
docs/
├─ README.md  requirements/  architecture/  adr/  spec/  api/  proposals/
├─ standards/  testing/  doc-governance/  research/
├─ history/         历史过程记录
├─ workbench/       从 CONTEXT.md 拆出的工作台材料
└─ status/          当前状态 README.md 与 history/
```

`docs/aegis/`、`docs/superpowers/` 为工具工作材料，归 `docs/research/history/` 并标明其性质。`docs/Phase-2-UNDO.md` 与 `docs/Phase-2-UNDO/` 一并归 `docs/history/`。`CONTEXT.md` 按主题先拆，各册补齐分册元数据后迁入工作台，旧基线项随迁移移除。当前合同通过文档入口导航，状态和过程记录各自归档。

## 8. 新文件放哪

- 前端界面去 `features/<域>/view/`，页面状态和动作去 `viewmodel/`，取数及数据转换去 `model/`。
- 后端业务去 `modules/<域>/`。HTTP 进 Controller，用例、规则、端口、适配器分别进 `application/`、`domain/`、`ports/`、`adapters/`。跨模块原语走 `shared/primitives/`，入口走 `entries/`，装配走 `composition/`。
- 测试跟随同一应用或包的 `test/`，镜像对应源码子路径。实施收口时把入口规则追加到 `AGENTS.md`。

## 9. 分阶段实施与统一门禁总表

拟按阶段各开一个 PR，实际创建按 D10 逐次确认。同一 PR 内更新移动涉及的引用、文档链接、校验配置、脚本和基线。本节是各阶段门禁的唯一总表，细则见两份分册；实施阶段不得跳过表内必跑项。

| 阶段 | 前置门禁 | 交付范围 | 必跑命令与客观通过判据 | 本阶段未验证边界 |
| --- | --- | --- | --- | --- |
| **0 · 冻结基线** | 维护者下达开工指令并分配/确认 Task 编号 | 建/复用 walkthrough；产出**机器可读清单**（JSON/脚本校验）：根白名单、8 控制器 160 路由快照（含 SSE/前缀例外）、逐文件模块与事务矩阵（定稿 `catalog` 归属）、导出面、逐层测试基线、前端 43 键文案映射、4 个代码基线文件、全仓文档链接与文档影响结论 | 校验脚本可重放且零报错；进阶段 1/2 前确认对应基线；进 3b 前须经维护者书面确认写入所有权、事务边界与 `catalog` 归属 | 未改业务代码与目录 |
| **1 · 根目录与文档** | 阶段 0 文档、根白名单与测试发现基线已确认 | 移 4 份 Vitest 与 2 份 Playwright 配置（根留 `vitest.config.ts`）；`CONTEXT.md` 拆入 `docs/workbench/`；`PROJECT-STATUS` 迁 `docs/status/` 并同 PR 修 45 断链 + 37 下移链接 + 12 `parent`；`Phase-2-UNDO` 迁 `docs/history/`；改文档检查及单测 | `bun run docs:check:ci`、`python scripts/size-governance.py`（docs+code）全绿；各层测试发现与阶段 0 基线零差异；`docs-baseline.json` 移除 `CONTEXT.md` | 业务代码、运行入口与容器未变 |
| **2 · 前端 MVVM** | 阶段 1 合并 + 阶段 0 前端基线已确认 | 拆 3 个前端代码基线文件；9 域迁 MVVM 并清零 `app/home/`、`app/(shell)/home/`、`apps/web/src/lib/`；迁文案与测试（`apps/web/test/` 进 typecheck）；启 Flat Config 越层、跨域入口与 `page.tsx ≤ 40 行` 检查 | `lint:web`、`typecheck`、`test`、`build:web`、`test:browser:component-lab`、**`test:browser`** 全绿（D31）；内联文案双向一致且总数不增；`code-baseline.json` 移除 3 前端旧键且无新增超标；`instrumentation.ts` 有效；PR 附测试能力映射与 Model 层人工审查结论 | 后端合并、Docker、Windows smoke |
| **3a · 插件与 HTTP 合同** | 阶段 2 合并 + 阶段 0 导出面基线已确认 | 建 `plugin-sdk`、`api-views` 及入口合同；切插件 SPI 与 Web HTTP 引用；迁契约测试；重生成 `bun.lock` | `bun install --frozen-lockfile`、受影响 `typecheck`/`test`/`build`（含 `build:web`）与新包入口合同通过；全仓扫描插件旧包与 Web 旧传输引用为 0 | 后端合并、进程 E2E、Docker |
| **3b-1 · 后端合并** | 阶段 3a 合并 + 维护者书面确认阶段 0 模块矩阵、事务边界与 `catalog` 归属 | 拆 `sources.ts` 基线文件；合并 API/Worker 进 `apps/backend`（`core.ts`+`worker.ts`）；建模块与 `UnitOfWork`；迁 Prisma/adapters/测试/Task 39/脚本/Docker/Compose；暂留 `AppController`；3 项 `scripts/ci/` 检查挂入 `ci.yml` `quality`；重生成 `bun.lock` | `bun install --frozen-lockfile`、`db:validate`、`db:generate`、隔离库 `db:migrate`、受影响 `typecheck`/`test`/`build`、**`test:property`**、**`test:e2e`**、**`test:acceptance`** 全绿；保留 130/137 守卫；双入口冷启动 + `dev:api`(tsx)/`dev:worker`(Bun) 热启动及退出正常；`UnitOfWork` 中途失败回滚通过；3 项 CI 检查以返回非零最小反例证明拦截；`code-baseline.json` 移除 `sources.ts`；干净环境核验 Docker（缺环境登记并留收口前补跑） | `AppController` 拆分与全量浏览器验收 |
| **3b-2 · 控制器拆分** | 阶段 3b-1 合并 | 137 条路由拆入模块控制器并移除 `AppController` 例外；接入 `api-views` Zod Pipe 并保留显式 parser 路径；守卫升级为 `AppModule` 全量 160 条零差异；同 PR 改架构 §14 与 ADR-0003 | 全量 160 条路由零差异（附迁移前后同口径证据）；Zod 合法/非法/未知字段、错误信封、状态码、大请求体、Hook 认证幂等、模型配置 parser 顺序与 SSE 行为测试通过；受影响 `typecheck`/`test`/`build`、`test:e2e`、**`test:acceptance`**、**`test:browser`** 全绿；可独立回滚 | 旧包清理与最终 Docker |
| **3c · 旧包清理** | 阶段 3b-2 合并 | 按阶段 0 清单删旧包/旧应用与根 `package.json` 残留脚本；重生成 `bun.lock` | `packages/` 仅余 `{api-views, plugin-sdk, logging}`，`apps/` 仅余 `{web, backend}`；活跃代码与配置旧包名引用为 0；测试能力映射无丢失；`bun install --frozen-lockfile` 与全仓 `typecheck`/`test`/`test:property`/`build` 通过；实跑 `test:docker`（缺环境登记并在阶段 4 前补齐） | 稳定文档收口与 Windows smoke |
| **4 · 全量收口** | 阶段 3c 合并 | 稳定文档、目录 ADR（拟 0035）、代码约定、测试入口、`AGENTS.md` 规则与高风险目录、文档导航与仓库地图收口 | **§9.1 整仓终态完成清单全部勾选通过** | 无；未满足 §9.1 任一项不得宣称收口完成 |

回滚以各阶段合并提交为单位，连同该阶段引用、锁文件、部署和文档一起还原；有后续依赖时按逆序回滚。3b-2 可退回 3b-1 过渡形态，完成 3b-2 才算完成后端模块化。阶段 3 的独立分支和 worktree 已获许可，创建 PR 仍须另行确认。

### 9.1 整仓终态完成清单（Done）

以下 5 组条件全部满足，才算本次仓库目录重构完成：

1. **目录与清理**：根目录与阶段 0 白名单逐项一致；`apps/` 仅含 `{web, backend}`，`packages/` 仅含 `{api-views, plugin-sdk, logging}`；`apps/web/src/app/home/`、`apps/web/src/app/(shell)/home/`、`apps/web/src/lib/` 清零；活跃代码、脚本与配置中旧工作区包名引用为 0。
2. **治理与自动门禁**：`docs/doc-governance/docs-baseline.json` 不再含 `CONTEXT.md`；`docs/doc-governance/code-baseline.json` 移除 4 个已拆分旧键且无新增超标；前端 MVVM 依赖检查与后端 3 项边界检查均已在 CI 生效。
3. **离线全量门禁（对齐 CI 全部 6 个 job 全绿）**：`bun run docs:check:ci`、`python scripts/size-governance.py`（docs + code 双轨）、`bun install --frozen-lockfile`、`bun run db:validate`、`bun run db:generate`、`bun run typecheck`、`bun run test`、`bun run test:property`、`bun run lint:web`、`bun run build`、`bun run test:acceptance`、`bun run test:e2e`、`bun run test:browser`、`bun run test:browser:component-lab`、`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-node.ps1`。
4. **容器验证**：在具备 Docker 的环境中至少实跑通过 1 次 `bun run test:docker`。若暂缺 Docker 环境，该项保持未关闭，不得宣称整体收口完成。
5. **覆盖与留证**：所有发生重写的模块均有“旧测试能力 → 新测试落点”映射；进程 E2E、浏览器 E2E 与验收层契约覆盖零丢失；Task walkthrough 与 `docs/status/README.md` 完整记录命令、实际结果与未验证边界。

## 10. 风险摘要

| 风险 | 控制措施 |
| --- | --- |
| 拆模块时部分写入提交，或形成循环依赖 | 先确认矩阵与单个事务的负责人，由同一事务调用各模块端口。 |
| API 随 Worker 代码合并加载执行插件 | 检查入口的完整依赖链，两个进程独立冷启动。 |
| 切换路径后文案、测试或文档漏检 | 逐层对照清单，切换路径和 CI 门禁一起提交。 |
| 锁文件、Prisma 与 Docker 路径分批更新导致部署断开 | 3b-1 一次迁通，3c 最终核验。 |

跨目录检查与已知路径炸点见[迁移风险](repo-layout-migration-hazards-v1.md)。

## 11. 稳定文档预期改动

- 实施时拟新增仓库布局 ADR（原方案拟用编号 0035，阶段 0 确认），记录 MVVM、后端模块化、双进程、测试分离和插件 SDK。
- 3b-2 同 PR 更新[架构 §14 所在分册](../architecture/0001-cosmos-foundation/part-13-17.md)与 [ADR-0003](../adr/0003-service-worker-api-boundaries.md)。后者定点把 executable 隔离的验收由构建级改为进程级，保留权限、内部运维和调度决定。
- 实施各阶段更新实际受影响的架构、规格和测试锚点。收口更新代码约定、测试入口、`AGENTS.md` 放置规则与高风险目录、文档导航，并重生成仓库地图。ADR-0002、0005、0016、0019、0026、0027 的叙述性历史路径保留；ADR-0034 的 10 条源码链接（`packages/*`、`apps/web`、`apps/api`、`apps/worker`，带行号锚点）随阶段 0 链接清单改写到新路径，避免旧包删除后断链。

## 12. 决策记录

决策者为维护者。D1–D12 源于 2026-11-20，D3 现行选择及 D13–D28 源于 2026-11-22，D29–D33 源于 2026-11-23。决策原话与历次记录见[需求记录](../requirements/0003-repo-layout-restructure.md)。

| 编号 | 现行决策 |
| --- | --- |
| D1 | 搬测试配置与文档，根 `tsconfig` 和体积豁免清单原地保留。 |
| D2 | Web 的九个业务域采用完整 MVVM 三层。 |
| D3 | 后端采用模块化单体 + 六边形，Nest 模块作业务边界。该选择替代早期严格 MVC。 |
| D4 | 测试放各应用或包的 `test/`，平行于 `src/`。 |
| D5 | 前端共享取数与数据转换放 `shared/model/`（见 §4）；后端应用合并后由各模块持有自身用例。 |
| D6 | Worker 的代码并入 `apps/backend`，保留双入口、双进程。 |
| D7 | Compose 继续四个 service，API 与 Worker 共用一个后端镜像、各用独立启动命令。 |
| D8 | 后端不设通用 `utils/`。跨模块原语进 `shared/primitives/`，由准入规则和 CI 约束。 |
| D9 | 先搬目录（阶段 1–2），再合并和改写后端（阶段 3）。 |
| D10 | 阶段 3 可用独立 worktree 与分支，创建 PR 须另行确认。 |
| D11 | 主册保持在健康区（≤30 KB 且 ≤9k token），不保留体积豁免；实施期若因新增内容触线，按治理规则拆分到健康分册。 |
| D12 | 已接受方案，仍未开工，等待维护者明确指示。 |
| D13 | 新建 `plugin-sdk`。插件从 SDK 和 `logging` 取得共享工作区依赖。 |
| D14 | `CONTEXT.md` 先拆后搬至 `docs/workbench/`。 |
| D15 | `.agents` 文档正文不动，可更新链接目标。Task 39 可执行代码和测试可迁出至 `scripts/acceptance/pi-ai-adapter/`。 |
| D16 | 四个代码基线文件先拆分再移动。 |
| D17 | 保留 `api-views` 与 `plugin-sdk` 两个包。`api-views` 可依赖 SDK，SDK 不反向依赖。 |
| D18 | 项目状态迁 `docs/status/`，同 PR 修 45 条历史断链、37 条因下移需改写的有效链接与 12 个 `parent`，并迁移 `docs/Phase-2-UNDO.md`，同步调整文档检查。 |
| D19 | 保留 NestJS。控制器经装饰器声明，`app.module.ts` 为 HTTP 组合根，不另建 `routes/`。 |
| D20 | 阶段 3 拆为 3a 插件与 HTTP 合同、3b 后端模块化、3c 旧包清理与最终验证。3b 按 D27 再分两步。 |
| D21 | `scripts/size-governance.py` 留在 `scripts/` 根目录。 |
| D22 | Playwright 只匹配 `.spec.ts`。测试覆盖口径已由 D30 修订为“行为契约不丢”（取代纯文件数下限）。 |
| D23 | Worker 使用 `composition/core.ts` + `composition/worker.ts`，API 只用 core。取消 `composition/backend.ts` 及按角色分支的 `createBackend(role)`。 |
| D24 | 阶段 0 出逐文件模块矩阵。一张表一个写入模块，跨模块原子写由一个应用用例和 `UnitOfWork` 持有，模块依赖为无环图（DAG）。 |
| D25 | 3a、3b-1、3b-2、3c 各跑受影响的 typecheck/unit/build。Prisma 与 adapters、Docker 和 acceptance 路径在 3b-1，架构 §14 与 ADR-0003 在 3b-2。 |
| D26 | 方案拆为主册、后端合同、迁移风险三册。 |
| D27 | `AppController` 在 3b-1 临时保留，3b-2 拆分并升级守卫为全 API 160 条 method + path 比对。 |
| D28 | Hook 与 `connections` 归 `sources`，`media-cleanup` 归 `content`，`catalog` 暂归 `system`，按阶段 0 矩阵复核。`scripts/` 根脚本原地保留。 |
| D29 | 本次重构按重写处理：优先复用已有业务代码与逻辑；复用代价高于重写或阻碍目标边界时允许并必须重写；重构后保证业务功能可用，行为、数据、权限与失败语义不退化。 |
| D30 | 测试覆盖改为“行为契约不丢”（修订 D22）：单测允许因重写增减文件数，PR 必附“旧测试能力 → 新测试落点”映射；进程 E2E、浏览器 E2E 与验收覆盖不得减少。 |
| D31 | 阶段 2 将 `bun run test:browser` 纳入硬门禁，衔接 `docs/testing/browser-acceptance-triage.md`（13 必须保留、15 行为保留，保留 `data-*` 钩子；抖动读 trace 对照台账，严禁删断言）。 |
| D32 | “最终业务功能可用”底线为离线 CI 全部 6 个 job（含 `windows-smoke`）全绿，且收口前在具备 Docker 环境至少实跑通过 1 次 `bun run test:docker`；未运行不得宣称收口完成。 |
| D33 | 验收标准统一收口至 §9 阶段门禁总表与 §9.1 终态清单；单文件拆分或边界适配可直接重写并说明理由，整域交互或整模块业务规则重写须先经维护者确认范围。 |

## 13. 审核闭环与开工前置

历次独立审核与维护者复核修订集中在 D13–D28（以 D15、D23–D28 为准），2026-11-23 新增重写定位（D29）及目标与验收标准收口（D30–D33）。开工前须获维护者明确指示；进入阶段 1/2 与 3b 前分别通过阶段 0 对应基线核对。
