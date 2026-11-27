# ADR-0035：仓库目录布局、前端 MVVM、后端模块化单体与测试分离

- 状态：accepted
- 日期：2026-11-27
- 决策者：维护者 Otirik
- 完整提案、阶段门禁与迁移边界见[仓库目录重构主册](../proposals/repo-layout-restructure-v1.md)、[后端合同分册](../proposals/repo-layout-backend-contract-v1.md)与[迁移风险分册](../proposals/repo-layout-migration-hazards-v1.md)；原始决策原话见[需求记录 0003](../requirements/0003-repo-layout-restructure.md)。

## Context

重构前，仓库在快速迭代中演化出 36 个根目录条目、10 个内部工作区包（`apps/{api,worker,web}` 与 8 个业务/传输/存储包），以及与源码混放的大量测试文件：

1. 根目录堆积 6 份测试框架配置和若干大文档（`CONTEXT.md`、`PROJECT-STATUS.md`），导航与职责分散。
2. 前端 `apps/web/src` 缺少清晰的视图、交互状态与数据访问边界，页面文件与 `lib/` 混合业务逻辑、fetch 与展示状态。
3. 后端拆成 `apps/api`、`apps/worker` 与 8 个细碎内部包，模块边界和事务归属反而被物理包切碎，同时 `AppController` 堆积 137 条路由。
4. 测试与源码同目录混放，目录扫描噪声大，单元/属性/进程 E2E/浏览器 E2E/验收的边界和覆盖口径不够清晰。

维护者在 2026-11-20 至 2026-11-23 拍板（D1–D33）：按“重写定位、优先复用业务代码、必须保证业务功能可用”原则对仓库实施分阶段结构重组，同时保持所有用户可见路由、字段、状态码、数据库 schema 与双进程故障隔离语义不退化。

## Decision

### 1. 根目录收敛与文档分区

- 仓库根目录严格收敛为 27 个受控追踪条目（见 Task 44 阶段 0 白名单）。
- 4 份 Vitest 配置与 2 份 Playwright 配置集中至 `config/`，根目录仅保留 `vitest.config.ts` 薄转发以兼容默认 `vitest` 发现；`tsconfig.base.json`、`tsconfig.node.json` 与 `.docs-size-exemptions.yml` 原地保留。
- 根状态与工作台文档分区收口：`PROJECT-STATUS.md` 迁至 `docs/status/README.md`，`CONTEXT.md` 拆迁至 `docs/workbench/`，`docs/Phase-2-UNDO.md` 迁至 `docs/history/`。

### 2. 工作区收口与插件 SDK

仓库工作区固定为三组共 7 个工作区包：

- `apps/`：`web`、`backend`（2 个应用）。
- `packages/`：`api-views`、`plugin-sdk`、`logging`（3 个共享包）。
- `plugins/`：`rss`、`collectors`（2 个连接器插件）。

依赖方向为单向受控图：

- `plugins/*` 仅依赖 `@cosmos/plugin-sdk` 与 `@cosmos/logging`，不再依赖任何后端内部包。
- `@cosmos/api-views` 持有 HTTP 公开视图、命令 Zod schema 与 `HttpCosmosClient`，允许单向依赖 `@cosmos/plugin-sdk`；`plugin-sdk` 严禁反向依赖 `api-views`。
- `apps/web` 仅依赖 `@cosmos/api-views` 与 `@cosmos/logging`。

### 3. 前端 MVVM 三层架构（`apps/web`）

- 9 个产品业务域（`reading`、`board`、`topics`、`entities`、`organize`、`library`、`automation`、`models`、`system`）采用完整 MVVM 分层，位于 `apps/web/src/features/<domain>/{view,viewmodel,model}/` 并经 `index.ts` 对外暴露。
- `apps/web/src/app/` 只保留 Next.js App Router 路由薄壳（每个 `page.tsx` ≤40 行），不承载业务状态或 fetch；`app/home/`、`app/(shell)/home/` 与历史杂物桶 `apps/web/src/lib/` 彻底清零。
- 跨页面共享基础设施与取数归入 `apps/web/src/shared/{ui,layout,model,copy,config,lib}/`。
- `model/` 层禁止引入 `react`、JSX 或 DOM API；`view/` 层禁止直连底层传输客户端；跨域导入必须经目标域 `index.ts`。规则由 ESLint Flat Config 与 `scripts/ci/check-web-layers.ts` 在 `lint:web` 自动阻断。

### 4. 后端模块化单体 + 六边形 + 双进程双入口（`apps/backend`）

- 合并原 `apps/{api,worker}` 及 8 个内部包为单一模块化后端 `apps/backend`，保留 NestJS HTTP 框架与双进程物理隔离（见 [ADR-0003](0003-service-worker-api-boundaries.md) 修订后的进程级与入口闭包级验收口径）。
- 入口与装配分离：`entries/api.ts` 仅依赖 `composition/core.ts`、`app.module.ts`、`modules/*` 与 `shared/`，严禁触及 `worker/` 或 `plugins/*`；`entries/worker.ts` 组合 `composition/core.ts`、`composition/worker.ts`、`worker/` 与 `plugins/*`。取消按角色条件分支的 `createBackend(role)`。
- 12 个无环业务模块（`catalog`、`provider`、`workflow`、`system`、`sources`、`agent`、`entities`、`organize`、`content`、`board`、`topics`、`story`）位于 `src/modules/<module>/`，内部分 `controller/`、`dto/`、`application/`、`domain/`、`ports/`、`adapters/`、`module.ts`、`index.ts`。
- 路由全部归属对应领域模块控制器（160 条路由由 `AppModule` 零差异反射守卫核验），HTTP 入参通过参数级 Nest `SchemaPipe` 绑定 `@cosmos/api-views` 的唯一 Zod schema；需先做权限/请求头/字节数防护的路由保留显式 body parser。
- 一张 Prisma 表仅有一个写入模块；跨模块原子写由单个应用用例持有并通过 `shared/storage` 的 `UnitOfWork` 共享同一 Prisma 事务客户端。
- 禁止设立通用 `utils/`、`helpers/`、`lib/` 目录；跨模块原语进入 `shared/primitives/` 且每项须被 ≥2 个业务模块消费。
- `scripts/ci/check-entry-closure.ts`、`scripts/ci/check-module-boundaries.ts` 与 `scripts/ci/check-shared.ts` 纳入 CI `quality` job 持续阻断违例。

### 5. 测试树镜像分离与容器化口径

- 各应用与包的测试从 `src/` 迁出至平行 `test/` 目录，按 `src/` 结构镜像分组；Playwright 仅匹配 `.spec.ts`，与 Vitest 严格分离。
- Docker 保持单一后端构建镜像，Compose 保持 4 个独立 service（`rss-fixture`、`web`、`api`、`worker`），其中 `api` 与 `worker` 共享后端镜像、以各自独立启动命令运行，共享数据卷。

## Consequences

### 正面影响

- 根目录、工作区、前后端模块与测试边界清晰可预测，单文件可读性与静态门禁覆盖显著提高，已清理 4 个历史超大代码基线文件与 `CONTEXT.md` 文档基线项。
- 模块边界、API 入口隔离（不加载执行插件）、共享原语准入与前端 MVVM 分层均由确定性 CI 脚本自动守护，不再依赖人工口头约束。
- 后端消除跨 8 个内部包的样板胶水与循环依赖风险，同时完整保留 API/Worker 双进程独立冷启动、热开发启动（tsx/Bun）与故障隔离能力。

### 代价与约束

- API 与 Worker 共享同一份 `apps/backend` 的 `tsconfig` 与构建产物，物理隔离从“包级隔离”转为“入口依赖闭包门禁 + 双进程独立冷启动验证”；若绕过 `check-entry-closure.ts`，Worker 执行代码可能意外泄漏进 API 进程。
- 测试与源码分离后，移动或重命名源码文件时需同步维护镜像 `test/` 路径与测试能力映射。
- `apps/backend/prisma/schema.prisma` 变更后仍须在全仓执行 `bun run db:generate`，否则类型检查与运行时客户端会漂移。

## Revisit Gate

当出现以下任一条件时，应重新评审本 ADR：

1. Worker 需要部署在独立运行时、不同编程语言或与 API 彻底拆分代码仓库（例如远程 Worker Gateway 落地且不再共享 SQLite/核心模型）。
2. 插件生态演化为不可信第三方扩展，需要独立沙箱进程或独立的公共发布包版本周期（此时 `@cosmos/plugin-sdk` 需升格为独立语义化版本契约）。
3. 后端单一模块规模持续增长并出现独立扩缩容或独立数据库需求，需从模块化单体拆出独立服务。
4. 前端业务域数量或跨端形态（如独立 Desktop Shell）导致 MVVM 共享层需要抽离为独立 UI/Model 包。
