# 需求决策记录：仓库目录重构（2026-11-20）

> 本文件保存仓库目录重构各轮的维护者拍板与审核记录，作为[仓库目录重构 Proposal](../proposals/repo-layout-restructure-v1.md)的决策依据。用户原话已按规则追加到[原始需求活跃分册](0001-original-requirements-active-2026-11.md)，此处保留原文副本便于与拍板对照。

## 原话

> 重构项目文件目录架构。
>
> ### 问题
> 当前项目文件目录十分不合理，大量文件散落，不成体系，难以阅读理解，可维护性和可扩展性几乎为0。
>
> ### 方案
> 当前项目是一个前后端分离的 AI 应用，所以：
> 1. 前端采取 MVVM 架构重构。
> 2. 后端采取 MVC 架构重构。
> 3. 测试不应该与项目代码放在同一目录下，应单独归类到单独的test目录下，并在test目录下按照父目录的结构进一步划分。伪代码举例（不要照抄，只是举例！！！）：
> ```
>     /前端
>     	index.ts
>         ...			// 其他文件
>     	/components
>         	button.tsx
>         /views
>         /store
>         ...			// 其他目录
>     	/test		// 测试目录
>         	/components
>             	button.test.tsx
>             /views
>             /store
>             ...
>     /后端
>     	index.ts
>     	...			// 其他文件
>     	/db
>         	db.ts
>         /schema
>         ...			// 其他目录
>         /test		// 测试目录
>         	/db
>             	db.test.ts
>             /schema
>             ...
> ```
> 4. 项目根目录根据文件内容也划分好各个子目录。
>
> ### 行动
> 请你使用 oil-plan 写一份文档，说明你最终会将项目的目录结构改成什么样，并详细说明各个目录的作用。

## 本轮未确定的点（按原话保留）

- “MVVM”和“MVC”是否按字面执行，还是按前后端各自的实际情况落地（后端为 JSON API，没有服务端视图）。
- 测试是集中在仓库根 `test/`，还是每个应用/包各自一个 `test/`。
- 根目录要“划分”到什么程度：工具强制放在根目录的配置是否也算散落。

## 2026-11-20 后续拍板（Agent 追问后由维护者选择）

| 问题 | 维护者选择 |
| --- | --- |
| 根目录收拾范围 | 搬测试配置与文档，`tsconfig` 留在根目录 |
| 前端 MVVM 深度 | 完整 `features/<域>/{view,viewmodel,model}` 分层 |
| 后端 MVC 深度 | **严格 MVC，重写整个后端** |
| 测试位置 | 每个应用/包内 `test/`，与 `src/` 平行 |
| Worker 归属 | **把 Worker 并入后端代码**：`apps/backend` 一个应用、`entries/api.ts` 与 `entries/worker.ts` 两个入口、两个进程；Docker 仍是两个 service 共用同一镜像 |
| 跨域工具函数 | **不设 `utils/`**：跨域共用的类型、接口、纯函数放 `models/shared/`，并加三条准入规则与 CI 检查 |
| 阶段顺序 | 允许先搬目录（阶段 1–2），再做后端合并与重写（阶段 3） |
| 分支隔离 | 允许阶段 3 创建独立 worktree 与分支；PR 创建仍需单独确认 |
| 文档体积 | 允许方案文档超过 9k token 警戒线，已登记 `.docs-size-exemptions.yml` |
| 开工时点 | **未开工**：等维护者另行指示；本次只更新文档 |

这些选择改变了改动规模：后端从 8 个模块合并为一个 `apps/backend`；只定点修订 ADR-0003 的一条构建级验收（改为进程级隔离），不重写其正文。方案与代价见[仓库目录重构 Proposal](../proposals/repo-layout-restructure-v1.md)。

## 2026-11-22 独立审核后的补拍板

维护者要求由一个独立只读子 Agent 审核方案。审核结论为“修完再开工”，并列出插件 SPI、文档链接全量校验、`CONTEXT` 体积基线、代码基线迁移、锁文件/Docker、Prisma 路径、Task 39 验收件、vitest/Playwright 配置、`instrumentation.ts` 位置等阻断项。维护者对其中四项补拍板：

| 问题 | 维护者选择 |
| --- | --- |
| 插件 SPI | **新建 `packages/plugin-sdk`**，插件只依赖它和 `logging` |
| `CONTEXT.md` | **先拆分再搬 `docs/workbench/`**，避免触发新体积警戒 |
| `.agents` 历史链接 | **只改链接目标，正文不改** |
| 代码基线四个文件 | **搬前先拆分**，不重登记超标基线 |
| `PROJECT-STATUS` | **迁 `docs/status/`，同 PR 修完历史断链与 `parent` 元数据**（二轮审核后选择） |
| 后端框架 | **保留 NestJS**，控制器用装饰器，不另建路由表目录（二轮审核后确认） |
| 后端架构 | **模块化单体 + 六边形**：每个业务能力一个 Nest 模块，模块内 controller/application/domain/ports/adapters；取代严格 MVC |
| 阶段 3 | **拆成 3a 插件 SDK / 3b 后端模块化 / 3c 删除旧包与部署**（二轮审核后确认） |
| 测试验收 | **测试文件数不得少于迁移前**，新增单独登记；Playwright 只匹配 `.spec.ts` |

上述选择与其余阻断项的修法已并入 Proposal 的 §9 阶段表与 §13 审核闭环；**仍未开工**，等维护者明确说“开始”。

## 2026-11-22 第三轮独立审核后的补拍板

第三轮独立只读审核确认“方向不变，先补合同再开工”，并指出路由基线、Worker 装配、模块矩阵/事务、阶段门禁等问题。维护者补拍板：

| 问题 | 维护者选择 |
| --- | --- |
| Worker 装配 | **A 共享装配函数**：`composition/backend.ts` 的 `createBackend()` 同时服务 API 与 Worker；Worker 不启动 Nest HTTP |
| 模块矩阵与事务 | 阶段 0 产出逐文件矩阵（含事务边界）；一张表一个写入模块；跨模块原子写由一个用例 + `UnitOfWork` 持有；3b 前置门禁 |
| 路由基线 | 全 API 160；AppController 137（快照 130 + Task 40 的 7）；StoryDeepRead 4；阶段 0 逐控制器清单 |
| 阶段门禁 | 3a/3b/3c 各跑受影响 typecheck/unit/build；Prisma 与 adapters 3b 同阶段；架构 §14/ADR-0003 3b 同 PR |
| 根目录统计 | 统一按 `git ls-files` 跟踪口径：36 → 约 27；文件系统 45 → 约 36，不再写 45→35 |
| 本轮动作 | **只修订 Proposal 并压缩旧章节，仍不开工**；不移动文件、不建 worktree/分支 |

## 2026-11-22 分册与后端合同补拍板

维护者确认以下现行决定。修订项以本节为准，前文继续保留各轮原始记录。完整方案见[主册](../proposals/repo-layout-restructure-v1.md)、[后端合同](../proposals/repo-layout-backend-contract-v1.md)和[迁移风险](../proposals/repo-layout-migration-hazards-v1.md)。

| 决策 | 维护者选择 |
| --- | --- |
| D15 · Task 39 | `.agents` 文档正文不动，可更新历史链接目标。Task 39 的可执行代码与测试可迁至 `scripts/acceptance/pi-ai-adapter/`。 |
| D23 · 共享装配 | API 只引 `composition/core.ts`。Worker 使用 `composition/core.ts` 和 `composition/worker.ts`。取消 `composition/backend.ts` 和按角色分支的 `createBackend(role)`。 |
| D24 · 所有权与事务 | 阶段 0 产出逐文件模块矩阵，附用例、路由、表、所有者、公开端口、依赖及事务边界。一张表一个写入模块，跨模块原子写由一个 application 用例通过 `UnitOfWork` 持有，模块依赖为有向无环图（DAG）。 |
| D25 · 阶段门禁 | 3a、3b-1、3b-2、3c 各跑受影响的 typecheck/unit/build。3b-1 迁 Prisma 与 adapters，同步 Docker 和 acceptance 路径。3b-2 同 PR 改架构 §14 与 ADR-0003。3c 清理旧包并最终验证 Docker。 |
| D26 · 方案分册 | 拆成主册、后端合同、迁移风险三册。 |
| D27 · AppController | 3b-1 作为临时例外保留现有 AppController 和 130/137 路由守卫。3b-2 单独 PR 拆分 137 条路由并将守卫升级为按阶段 0 全 API 160 条 method + path 零差异比对。3b-2 可独立回滚，必须完成才算后端模块化结束。 |
| D28 · 模块与脚本位置 | Hook 和 `connections` 归 `sources`，`media-cleanup` 归 `content`，`catalog` 暂归 `system`，阶段 0 核对依赖再定。`scripts/` 根脚本原地保留，新增检查放 `scripts/ci/`。 |

## 2026-11-23 重写定位补拍板

本次补拍板对应主册 D29。维护者确认本次重构按重写处理。原话见[原始需求活跃分册](0001-original-requirements-active-2026-11.md)。

| 问题 | 维护者选择 |
| --- | --- |
| 重构性质 | **按重写处理**，可复用部分业务代码与业务逻辑 |
| 业务可用性 | 重构完成后必须保证业务功能可用 |
| 复用与重写 | 优先复用已有业务代码或业务逻辑；必要时必须重写业务代码或业务逻辑 |

## 2026-11-23 目标与验收标准审核补拍板

经只读审核指出 D29（按重写处理）与既有“测试文件数只增不减”冲突、阶段 2 漏列浏览器 E2E、Docker/Windows smoke 底线不清及验收散落三册等问题后，维护者确认以下 4 项决定（对应主册 D30–D33）：

| 决策 | 维护者选择 |
| --- | --- |
| D30 · 测试覆盖口径 | 改为“行为契约不丢”口径（修订 D22）：允许重写导致单元测试文件数增减，但 PR 必须附“旧测试能力 → 新测试落点”映射表；进程 E2E、浏览器 E2E 与验收层覆盖不得减少。 |
| D31 · 阶段 2 浏览器验收 | 阶段 2 将 `bun run test:browser` 纳入硬门禁，正式衔接 `docs/testing/browser-acceptance-triage.md`（保留产品契约与 `data-*` 钩子；抖动按 trace 与已知台账核查，严禁删断言放行）。 |
| D32 · 最终业务可用底线 | 离线 CI 全部 6 个 job（含 `windows-smoke`）全绿，且收口前在具备 Docker 环境中至少实跑通过 1 次 `bun run test:docker`；未运行 Docker 不得宣称收口完成。 |
| D33 · 统一门禁总表与终态清单 | 验收标准统一收口至主册 §9 阶段门禁总表与 §9.1 整仓终态完成清单（固定前置、交付、必跑命令与判据、未验证边界）；单文件拆分或边界适配可直接重写，整域交互或整模块业务规则重写须先经维护者确认范围。 |

**仍未开工**。本轮仅更新方案和需求记录，实施须等维护者明确指示。
