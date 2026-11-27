---
range: 后端装配、模块与事务、路由拆分及迁移验收
tags: [仓库重构, 后端合同]
sealed_at: —
tokens: 6400
parent: repo-layout-restructure-v1.md
---

# 仓库目录重构 · 后端合同 v1

> 状态：**accepted（主方案分册）**。2026-11-22 由维护者确认分册与 3b 拆分；2026-11-23 补充重写与复用约束，并对齐主册 §9 统一门禁总表与 D30–D33 口径，实施尚未开始。
> 父册：[仓库目录重构主册](repo-layout-restructure-v1.md)。跨目录风险和 HTTP 入参校验见[迁移风险](repo-layout-migration-hazards-v1.md)。

本册固定实施时的后端边界。API 和执行角色共用一套业务用例，继续各自运行。用户可见的路由、字段、状态码、数据库和进程故障隔离沿用现有合同。

后端按重写处理：模块、装配、分层和测试组织重新设计。已有用例、领域规则、仓储、适配器和路由行为优先复用；复用代价高于重写、或旧结构阻碍目标边界时，允许并应当重写。复用或重写都必须保住用户可见路由、字段、状态码、数据库 schema 与已有迁移，并由行为测试、路由验收和进程 E2E 证明业务可用。

## 1. 现状与基线

- 全 API 由 8 个生产控制器注册 160 条路由。AppController 137 条（G03 快照 130 + Task 40 的 7），StoryDeepReadController 4 条，其余 6 个合计 19 条。现有守卫还检查 AppController 的 handler 名，并对 StoryDeepRead 单列断言。[路由守卫](../../apps/backend/test/composition/app.controller.route-table.test.ts)
- 生产代码只有两个 `@Module`，分别是 `AppModule` 和 `ModelConfigurationModule`。API 在 Nest 模块附近手工创建 logger、catalog、仓储、workflow store 和用例，Worker 在自己的启动代码中另建依赖。[API 装配](../../apps/backend/src/app.module.ts)、[Worker 入口](../../apps/backend/src/entries/worker.ts)
- `storage-prisma` 生产代码约有 117 处 `$transaction()` 调用。计数按直接调用点统计。阶段 0 还要盘点事务内部的读写、共享辅助函数和外部副作用。

## 2. 共享装配（方案 A）

装配负责构造对象并连接用例与端口。应用只有一份源码和编译产物，API、Worker 各从入口建立自己的实例。

| 目标路径（相对 `apps/backend/src/`） | 职责 |
| --- | --- |
| `composition/core.ts` | 只构造 logger、catalog、Prisma（含模块持久化端口实现）和各模块 application。接收各进程传入的配置，可注入测试替身。禁止直接或间接 import `worker/`、`plugins/` 或 Nest HTTP。只装工作流入队和查询需要的能力，实际执行 host 留给 Worker。 |
| `composition/worker.ts` | 复用 core 的结果。追加连接器、代理 fetch、媒体执行、独立 Admin、workflow host 和 agent action；把执行侧能力注册到 Worker runtime。同一进程只构建一套 core 实例。 |
| `entries/api.ts` 与 `app.module.ts` | HTTP 入口启动 Nest。API 的装配依赖只引 core，`app.module.ts` 把实例注册为 Nest Provider（如 `useValue`），并保留 API 专属 HTTP 发现、模型配置和防护接线。 |
| `entries/worker.ts` 与 `worker/` | Worker 的装配依赖只引 core + worker，直接驱动 runtime。继续使用独立内部 Admin 端口，产品 HTTP 只由 API 进程监听。 |

取消 `composition/backend.ts` 和 `createBackend(role)` 这类单函数按角色分支的写法。工作区依赖中的 `apps/backend -> plugins` 仅限 **Worker only**。若 core 引入的 barrel（集中导出入口）会带入执行模块，须收窄导入面。

3b-1 增加 `scripts/ci/check-entry-closure.ts`。复用现有 `madge`，用后端 tsconfig 解析别名、工作区包和实际构建入口，沿完整导入链检查 API 入口。若出现 `worker/` 或 `plugins/`，打印命中链并失败。无法解析的运行时导入要先查明，不能按通过计算。两个入口分别从冷进程启动，确认 API ready、API 进程不加载 executable、Worker 的 Admin 和执行可用。沿用 `api-worker-independence` 的原断言，仅更新启动路径和参数。两个后端 Compose service 共用镜像，分别以 `node dist/entries/api.js` 与 `node dist/entries/worker.js` 启动；四个 service 仍为 `rss-fixture`、`web`、`api`、`worker`。Worker 停机时 API 仍能读已保存内容，drain 只作用于 Worker。

## 3. 模块及归属

每个模块在 `modules/<模块>/` 有 Nest Module、HTTP Controller（有路由时）、`application/`、`domain/`、`ports/`、`adapters/` 和公开的 `index.ts`。Controller 通过本模块 application 读写数据。模块 `dto/` 只绑定 `api-views` 的 schema 到 Nest。用例调用本模块端口和其他模块公开端口，适配器由组合根注入。跨模块只走公开入口，禁止深引用对方的 controller、domain、adapters。领域规则与 Prisma、Zod、Nest 分离。

| 模块 | 业务归属 |
| --- | --- |
| `content` | 采集内容规范化、入库、查询、重建、表示选择和 `media-cleanup` 用例。执行器仍由 Worker 装配。 |
| `story` | Story 生命周期、修订、合并/拆分、阅读和深读产品入口。生成执行使用 agent/workflow 的公开端口。 |
| `topics` | 主题、成员与主题关系。 |
| `entities` | 实体本身、实体关系及其与内容的关联。 |
| `organize` | 标签、集合、收藏、批注等整理能力，具体关系表以阶段 0 矩阵为准。 |
| `board` | 看板、分区、区块、展示位置。 |
| `sources` | 来源、采集计划、`connections`、`HookController`。 |
| `workflow` | 工作流入队、查询、运行和任务持久化端口。执行调度归 Worker runtime。 |
| `agent` | Agent 用例、动作端口和 PI AI 适配器。 |
| `provider` | 模型供应商、配置模型、凭证生命周期和供应商模型发现用例。HTTP 安全接线留在 `app.module.ts`。 |
| `system` | 系统配置。`catalog` 暂归此处。阶段 0 如发现 system 因此反向依赖业务模块，把 catalog 明确列为 `modules/catalog` 并更新依赖图。 |

`POST /hooks/collection-plans/:token` 保持在 `/api/v1` 外，前缀排除规则留在 `entries/api.ts`。`shared/http` 承载四道安全闸门的 HTTP 层实现和协调：体积限制、速率限制、常量时间凭证校验、以外部事件标识入队的幂等。凭证从请求头读，不回显、不入日志。不存在的入口与无效凭证仍返回同一结果。验证凭证和持久化幂等时，由闸门经 `sources`/`workflow` 用例及其端口调用现有业务实现。计划启用状态、持久工作流可用性等规则仍由业务层执行。[现有 Hook](../../apps/backend/src/modules/sources/controller/hook.controller.ts)

`shared/primitives/` 只收至少两个模块在用且无业务分支的原语，例如通用错误和结果类型。包含计划归属、连接命名空间或冲突处理的代码随 `sources`。`shared/http/` 收 Nest 的守卫、拦截器、过滤器和中间件。`shared/storage/` 的准入见下节。后端不设通用 `utils/`、`lib/`、`helpers/`，首次实现必须挂载边界和共享检查。[CI 挂载](repo-layout-migration-hazards-v1.md#6-ci-门禁挂载)

## 4. 逐文件矩阵、事务与数据所有权

阶段 0 逐文件标记旧位置、目标模块与层、关联测试。每个写用例或路由记录下表列出的内容，并链接实际写入点，包括事件、级联写和后台任务。为每个当前事务标明调用者、共享事务的端口和失败后的结果。覆盖 `application`、`domain`、`storage-prisma` 的顶层文件与嵌套仓储，以及 API、Worker 的用例接线。先由维护者确认矩阵，再进 3b。

| 用例 / 路由 | 写入的表 | 数据所有者 | 公开端口 | 依赖模块 | 事务边界 |
| --- | --- | --- | --- | --- | --- |
| 一个用例可对应多个路由，逐文件附旧路径与新落点 | 列出数据库写入及级联影响 | 每张表唯一写入模块 | 消费者可调用的应用或仓储接口 | 按方向记录调用 | 哪个 application 用例开启、参与端口、提交/回滚和事务外动作 |

一张表只由一个模块写。其他模块通过该所有者的端口读写，禁止跨模块拿 Prisma client。一次原子提交只由一个 application 用例持有。参与端口接收同一个事务上下文，在同一 Prisma 事务内工作。模块依赖保持为有向无环图（DAG）。发现双向调用时先调整所有权或把跨模块编排上提至只向下依赖的用例，禁止用 `forwardRef` 消掉表面的错误。

`UnitOfWork`（工作单元）把多张表的写入合成一次提交。用例掌握时机，由 `shared/storage` 的 Prisma 实现真正开启事务。接口示例中的端口名是示意，最终名称由矩阵确定。

```ts
declare const transactionContext: unique symbol;
interface TransactionContext {
    readonly [transactionContext]: true;
}

interface UnitOfWork {
    run<T>(work: (tx: TransactionContext) => Promise<T>): Promise<T>;
}

interface TopicStoryMembershipWriter {
    reassignStory(from: string, to: string, tx: TransactionContext): Promise<void>;
}
```

Prisma 版 `run` 在一个 `$transaction` 回调中创建上下文，适配器在存储边界内解出同一事务客户端。应用和领域层看不到 Prisma 类型。必经事务的端口参数 `tx` 为必填，适配器不自行开启嵌套事务，也不改用全局 client。异常由外层原子回滚。禁止用 `AsyncLocalStorage` 隐式传递。测试要求同一个 `tx` 传到每个端口，并让中途某一端口失败，验证前序写入也回滚。

### 从现有事务倒推拆法

下列是已有事务和拟落点。事件表、全仓级联关系及所有权定稿由阶段 0 矩阵负责。

| 真实写入 | 拟归属及发起方 | 必须保住的边界 |
| --- | --- | --- |
| [Story merge](../../apps/backend/src/modules/story/adapters/story-merge-adapter.ts) 当前在一个事务中改 `Entry`、`EntryStoryLink`、`TopicMembership`、`StoryEntity`、`CollectionItem`、`Favorite`、`LabelAssignment`、`Annotation`、`SpotlightPlacement`、`StoryAlias` 并记事件 | 以 `story` 的 merge 用例为起点，Entry/相关链接由各自的唯一所有者端口改。按矩阵确认 `content`、`topics`、`entities`、`organize`、`board` 的写入面和依赖方向。 | 去重、别名、关系重指向、事件一次提交。若只拆库方法导致环，先调整编排位置再迁。 |
| [看板分区](../../apps/backend/src/modules/board/adapters/board-content-adapter.ts) 的 `createSection` 与[集合加条目](../../apps/backend/src/modules/organize/adapters/collections-adapter.ts) 的 `addCollectionItem` | `board` 持有分区位置和写入。`organize` 持有集合条目与去重，各自的用例独立发起事务。 | 分区移位、插入、事件同一事务。集合成员的查重、插入、事件同一事务。详情加载保持原有提交后语义。 |
| [Provider 凭证](../../apps/backend/src/modules/provider/adapters/model-provider-credential-repository.ts) 的 `register`/`publish` 和 [Provider 删除](../../apps/backend/src/modules/provider/adapters/model-provider-removal-repository.ts) | `provider` 持有 `ModelProvider`、`ModelConfigurationOperation` 和 `ConfiguredModel`。 | 注册和发布分别提交各自的数据库操作。删除时版本/待处理状态与子模型检查和删除同一事务。凭证文件 I/O、故障恢复与删除后清理留在事务外，沿用补偿与幂等。 |

`shared/storage/` 仅包含 Blob 通用端口和适配器、UnitOfWork/事务上下文的 Prisma 实现、Prisma CLI 定位与运行基础设施。仓储的表写入实现归各模块 `adapters/`。事件持久化同样指定唯一所有者。Blob 文件系统操作不参与 SQLite 原子提交，业务层保留原有补偿。来源与 Agent 分别持有外部 HTTP/LLM 端口。用例需要可预测的时间或 ID 时，通过专用接口注入。共享存储不承载业务校验、跨域编排或全量业务仓储。

## 5. 路由守卫与 3b 的交付边界

阶段 0 按控制器冻结 160 条路由，保存最终对外 method + path，包含 `/api/v1` 和 Hook 前缀例外，并标记 SSE 路由以便单独保留协议断言。守卫对排序列表做等值比较，另验证没有重复的 method + path。控制器与 handler 名只用于诊断和逐文件归属。

| 阶段 | 交付与验收 |
| --- | --- |
| **3b-1** | 合并 API/Worker、建立模块和装配、先拆 `storage-prisma/.../sources.ts` 基线文件并迁 Prisma 与适配器、测试、Task 39、脚本及 Docker。`apps/backend/src/app.controller.ts` 作为临时例外保留。G03 快照有 130 条路由，其旧表头登记 122。把活动守卫的快照放入后端测试树并将新表头写为 130，历史 Task 快照原样保留。守卫验证 AppController 137 条及原 handler 名，继续单列 StoryDeepRead 四条，测试注释更新为 137。必过：`bun install --frozen-lockfile`、`db:validate`、`db:generate`、隔离库 `db:migrate`、受影响 typecheck/unit/build、`test:property`、`test:e2e`、`test:acceptance`、双入口冷启动与 `dev:api`(tsx)/`dev:worker`(Bun) 热启动及信号退出、`UnitOfWork` 同事务中途失败回滚测试、3 项 CI 边界检查的最小反例拦截证明，以及 `code-baseline.json` 移除 `sources.ts` 旧键。完整门禁见[主册 §9](repo-layout-restructure-v1.md#9-分阶段实施与统一门禁总表)。 |
| **3b-2** | 将 137 条路由拆进所属模块 controller，解除过渡 facade 与边界检查临时例外。守卫从 `AppModule` 的 Nest 注册图收集所有控制器（含递归 imports 的动态模块），用 `MetadataScanner` 读路由元数据，按与阶段 0 相同的前缀规则生成路由。与 160 条 method + path 做零差异比对，不绑定 AppController 类名或 handler 名，并补迁移前后同一方式收集的证据。行为测试覆盖 Zod 合法/非法/未知字段、错误信封、状态码、过大请求体、Hook 认证幂等、模型配置 body parser 顺序与 SSE 协议。必过：受影响 typecheck/unit/build、`test:e2e`、`test:acceptance`、`test:browser` 全绿，同 PR 改架构 §14 和 ADR-0003，独立 PR 可单独回滚。完整门禁见[主册 §9](repo-layout-restructure-v1.md#9-分阶段实施与统一门禁总表)。 |

3b-2 独立开 PR 和独立回滚，回到 3b-1 时恢复原守卫和过渡控制器。3b-2 完成才算后端模块化完成。ADR-0003 仅把 executable 隔离的验收改为进程级，原服务边界、TaskStore 权威和禁止 API 同步执行的决定继续有效。

## 6. 包、测试和导出面迁移

`application`、`domain` 分别归模块用例与领域规则。`storage-prisma` 的业务仓储进各模块 adapters，`blob-store` 进 `shared/storage`，`agent-pi-ai` 进 agent adapters，`worker-admin` 进 `worker/admin/`。`logging` 留在共享包。

3a 先锁定插件对接接口（SPI），包括 connector 与注册表、执行错误和状态句柄、`LoggerPort`、规范化内容/附件/指标值类型及 helper、连接器描述、执行快照、连接投影、媒体能力和来源配置 schema。阶段 0 核对逐文件导出及消费者，3a 将插件引用切到 `plugin-sdk`，HTTP 引用切到 `api-views`。扫描现有 7 组 `entry-surface.txt`/入口合同测试的实际覆盖，再移除不再存在的包的保护面。保留 collectors 入口合同，给 `api-views`、`plugin-sdk` 各补入口合同。

| 阶段 | 测试落点 |
| --- | --- |
| 3a | `contracts` 20 个及 `transport-http` 12 个测试归 `packages/api-views/test` 的迁移清单，SPI 相关测试归 `packages/plugin-sdk/test`。阶段 0 逐文件标记若同一文件覆盖 SPI 与 HTTP，则拆到两个测试目录并单独登记。 |
| 3b-1 | `application` 37、`domain` 3、`storage-prisma` 77、`apps/api` 32、`apps/worker` 12 项为各旧位置盘点数，API/Worker 与三包测试进 `apps/backend/test/{modules,worker,composition,shared}`；`shared/primitives`、`shared/http`、`shared/storage` 的测试随 `test/shared/` 落位，`entries/` 不单列测试目录，由进程 E2E 与入口闭包检查覆盖。已于 3a 迁出的 SPI 测试以映射登记，避免重复迁移。进程 e2e、fixtures 同阶段进后端测试树，合并包的其他测试也须逐文件落实。 |
| 3b-2 | 改路由守卫与拆分后控制器测试的归属，保留全部行为断言。 |
| 3c | 删除各旧包前对照阶段 0 逐层测试基线与 D30 重写能力映射表：单元测试允许随重写调整文件数，但每项原有行为契约须有明确新落点与收集命令；进程 E2E、浏览器 E2E 与验收层覆盖不得减少，新增与跨层映射单列。 |

切换测试 include 前先确认目标目录已有文件。含 `import.meta.dirname`、`import.meta.url`、深相对 import、`repositoryRoot` 和 Prisma 迁移路径的测试逐一改锚点。后端与共享包的 `test/tsconfig.json` 一并进 typecheck，`tsconfig.build.json` 排除测试。3a、3b-1、3b-2、3c 各跑受影响的 typecheck、单测与构建。两个 3b 子阶段及 3c 同时核对根门禁，避免路径变更只在局部通过。

## 7. 后端路径切换清单

- 3b-1 把 schema 和历史 migrations 原样移入 `apps/backend/prisma/`，Prisma 依赖归后端，适配器同阶段切换。`prisma-cli.ts` 进 `shared/storage/`，从当前文件向上查找对应的 `package.json`，随后沿用包内、提升与 Bun store 的解析回退。源码和 `dist` 的层级都要覆盖，避免固定 `..` 深度。[现有 CLI 解析](../../apps/backend/src/shared/storage/prisma-cli.ts)
- Story 验收将 `historicalSchemaPrefix` 固定为 `packages/storage-prisma/prisma`，供冻结 commit 的 `git ls-tree`/`git show` 和临时快照路径使用。`workingSchemaPrefix` 设为 `apps/backend/prisma`，读取工作树叠加层后将其写入同一历史快照目录。保持隔离数据库和来源清单，测试同步从新目录读工作树、从历史布局读临时快照，验收 CI 仍取完整历史。[隔离脚本](../../scripts/acceptance/story-agent-isolation.ts)、[runner 测试](../../scripts/acceptance/story-agent-runner.test.ts)
- 3b-1 保留 `dev:api` 经 tsx watch、`dev:worker` 经 Bun watch，各指向自己的 TS 入口。后端统一 tsconfig 保留 `experimentalDecorators` 和 `emitDecoratorMetadata`。该选项会改变 tsc 的装饰器元数据输出，Worker 使用同一配置编译但继续不依赖 Nest 注入和反射。分别验证 tsx/Bun 开发启动、构建后的 Node 入口与信号退出，将装饰器和 `reflect-metadata` 依赖限制在 HTTP 一侧。[现 API 开发命令](../../apps/api/package.json)、[现 Worker 开发命令](../../apps/worker/package.json)
- 3b-1 同 PR 改开发、Prisma、smoke、进程 e2e、acceptance 与 Task 39 的入口、旧包导入和资源路径。更新 Docker COPY、安装工作区清单、Prisma generate 的时机、schema 与 CLI 路径、`start-api.sh`、Compose 两入口。用旧目录已不存在的安装环境确认两进程可启动，避免本地残留掩盖漏改。Docker 和验收不得拖到 3c。[启动脚本](../../docker/start-api.sh)、[Dockerfile](../../docker/Dockerfile)、[Compose](../../docker/compose.yml)
- 3a、3b-1 与 3c 都重生成 `bun.lock`，分别以 `bun install --frozen-lockfile` 核对锁与当期工作区一致。3c 清理旧包后须做最终 `bun run test:docker` 验证；按 D32，若当前机器暂缺 Docker 须显式登记未验证并在阶段 4 收口前在具备 Docker 的环境补跑通过，未实跑不得宣称重构收口完成。
