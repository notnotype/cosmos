# Cosmos Project Status

> P0 工作区定时自动刷新 Workspace Auto-Refresh v1（2026-12-08，第 51 号纯增量迁移 `20261204100000_workspace_refresh_policy`）：`Workspace` 增可空 `refreshPolicyJson TEXT`（既有默认 `NULL` 仅手动刷新），10 处迁移边界同步至 #51；`@cosmos/api-views` `workspace.ts` 增 `workspaceRefreshPolicySchema`（`enabled`/`intervalMs` 复用 `triggerIntervalSchema` 1s–31d/`onlyWhenStale` 默认 `true`）与 `workspaceLimits` 刷新区间，接入 `WorkspaceSummary`/`WorkspaceDetail`/创建与更新命令（`entry-surface.txt` 716→718），零新增路由；后端 `WorkspacesStorePort.listScheduledRefreshTargets()` 复用 `computeFreshness`/`TERMINAL_RUN_STATUSES`/`lastRunAt`，`PrismaWorkspaceSynthesisAdapter` 入队同事务发 `workspace.generation_queued.v1`（非空 `workflowRunId` 幂等去重）；Worker 新增 `apps/backend/src/worker/workspace-scheduling.ts` 接 `WorkerRuntime` `"workflow-schedule"` 泳道（独立 `try/catch`、`workspace-schedule:<workspaceId>:<bucket>` 幂等、`onlyWhenStale`/0 绑定/活动任务跳过、惰性检查默认模型与同桶日志去重）；Web 集中文案 `workspaces.ts` 增 `refreshPolicy`（0 禁用词）、`LiveProvider` `"workspaces"` 映射 `workspace.generation_queued.v1`、`WorkspaceRefreshPolicyFields` 接入新建/编辑弹窗与列表/详情定时徽标。离线门禁全绿（`db:validate`/`db:generate`/`typecheck`/`lint:web`/`check-web-layers`/`check-entry-closure` 274/`check-module-boundaries` 298/13/`check-shared` 6/`size-governance` 992 文件 PASS/`docs:check`/`build`）；`test` 258/258（初 249/258，更新 #51 后复跑 9 文件 17/17）、`test:e2e` 8/8（整批 7/8，单跑 `recovery.e2e.test.ts` 1/1；含 `workspace-scheduling.e2e.test.ts`）、`test:acceptance` 7/7（整批 5/7，清 `COSMOS_TEST_API_KEY`/`COSMOS_AGENT_API_KEY` 后复跑 `connection-smoke.test.ts`/`story-body-acceptance.test.ts` 43/43）、`test:browser` 76 passed, 1 flaky（`story-deep-read.spec.ts` 重试 #1）, 2 skipped, 0 failed（含 `workspace-auto-refresh.spec.ts`/`workspace-loop.spec.ts`）；未跑 `test:docker`/`smoke-node.ps1`/真实 Provider 外呼与生产部署。
>
> P2 后端双轨清理（2026-12-03，迁移 #50 `20261203100000_drop_legacy_run_step`）：删 `Run`/`Step` 表、`Job`/`DomainEvent`/`Observation` 旧 `runId`/`stepId` 列与 `source-ingest` 作业；删 `IngestionWorker`/`IngestionService`、`COSMOS_WORKFLOW_HOST_ENABLED` 与 `GET/PUT /api/v1/config/default-model`（404 登记 `POST_TASK44_REMOVED_ROUTES`），改 `ProbeWorker`（`"probe"` 泳道）跑 3 类探测；来源/计划诊断与 `GET /runs/:runId` 单查 `WorkflowRun`，`toJobSnapshot` 投影 `workflowRunId`；`@cosmos/api-views` 720→716；补 `discoveryChannel` 与 `LoggerPort.withContext`；11 测试与退化种子迁 `cosmos.ingest@1`。`db:validate`/`db:generate`/`build:packages`/`typecheck`/`lint:web`/3 边界/`size-governance`/`build`/`api-views`(34/271)/回归(34/139+4/16)/`test`(253/257+4/4)/`test:e2e`(7/13)全绿；未跑 `test:browser`/`test:acceptance`/`test:docker`/`smoke-node.ps1`。
>
> P1 阅读状态追踪 ReadState v1（2026-12-03，第 49 号纯增量迁移 `20261202140000_read_state_v1`）：`SavedView` 增可空 `readStatus`，新建无外键 `StoryReadState` 表；`@cosmos/api-views` 增 `read-state.ts`（`unread`/`updated`/`read`、4 态过滤、`readStates` 导出与 `migrateStoryUserState.readState`，`entry-surface.txt` 698→720），`ContentClient`/`OrganizationClient` 补过滤与 4 方法；后端（13 模块 19 控制器）增 `shared/primitives/read-state.ts`、`OrganizeController` 4 条 `/api/v1/read-states*` 路由（登记 `POST_TASK44_ADDED_ROUTES`，幂等写入）、`feed`/`search` 4 态过滤、Merge 继承/去重（`read_state.merged.v1`）、Split 可选迁移与用户导出第 8 类真相；Web 增集中文案 `read-state.ts`（0 禁用词）、`LiveProvider` `"read-states"` SSE、`ReadStateBadge`、`/stories/[id]` 打开标已读/更新提示/手动切换、`/library` 筛选/`SavedView`/本页批量已读与看板/专题/整理联动。`db:validate`/`typecheck`/`lint:web`/3 项边界检查/`size-governance.py`（988 文件）/`test`（258/258，1693/1693）/`build` 与 Playwright 5 份规范（6/6）全绿。
>
> 持续专题工作区 Workspace v1（2026-12-02，第 48 号增量迁移 `20261202100000_workspace_v1`，未碰 `Artifact` 表）：后端第 13 模块 `apps/backend/src/modules/workspaces/`（13 模块无环 DAG）、5 张 Prisma 表（`Workspace`/`WorkspaceInputBinding`/`WorkspaceArtifactRevision`/`WorkspaceGenerationRequest`/`WorkspaceInteractionState` 及 `WorkflowRun` 3 反向关联）、工作流 `cosmos.workspace-synthesis@1` 与 `workspace-artifact.publish@1`、`WorkspacesController` 11 路由（全站 18→19，三表原子入队、CAS 互斥、租约发布、0 源入队前 400 `invalid_configuration`、失败/取消不覆写、软删阻塞活动 Run 409、交互状态独立 CAS）；`@cosmos/api-views` 增 `workspace.ts`（`workspaceLimits`、4 模板、3 绑定+单主锚点、3 新鲜度）、`board.ts`（`workspace-list`/Spotlight `workspace`）与 `WorkspacesClient` 11 方法（`entry-surface.txt` 698 项）；Web 增 `/workspaces` 与 `/workspaces/[id]`（侧栏 9→10）、`shared/copy/areas/workspaces.ts`（0 禁用词）、`"workspaces"` SSE 与看板跳转。`db:validate`/`typecheck`/3 项边界（272 文件/13 模块/5 共享原语）/`lint:web`/`test`/Worker 耐久/`test:acceptance`（7/90）/`build`/`size-governance.py`（977 文件）及 Playwright 4 份（14 passed，首屏 JS 320.5KB）全绿；未验公网 Provider 与生产部署。
>
> 采集后自动理解闭环（Post-Ingest Knowledge Workflow v1，2026-12-01，单列迁移 `20261201180000_collection_plan_knowledge_policy`）：`3ef0985` 后落地采集后自动理解——`@cosmos/plugin-sdk` / `@cosmos/api-views` 增 `SourceKnowledgePolicy`（`enabled`/`task`/`maxStoriesPerRun` 1–20 默认 3/`includeRevised`）与 `knowledge.enqueue-post-ingest@1`；`CollectionPlan` 增可空 `knowledgePolicyJson` 并冻结进 `SourceExecutionSnapshot`；`library.ingest@1` 透出 `storyId`/`entryId`/`entryRevisionId`；`cosmos.ingest@1` 升 `source-snapshot-v3`，在 `collection-plan.checkpoint@1` 后经租约栅栏幂等入队 `cosmos.story-agent@1`（单篇隔离、跳过历史壳与同版待审、缺默认模型记 `knowledge.auto_enqueue_skipped.v1` 跳过、严守 ADR-0028）；候选发出 `story.agent_candidate_created.v1` 经 `"candidates"` SSE 推至 `/organize?tab=candidates`，`/automation` 计划行补表单。`db:validate`/`db:generate`/`build`/`typecheck`/`lint:web`/4 项边界/`test`（243/1613）、`test:e2e`（7/13）及聚焦浏览器 E2E 4 份（8/8）全绿；未跑全量 `test:browser`/`test:acceptance`/`test:docker` 与真实外部 Provider。
>
> Phase 3 产物与 Agent 生成控制闭环（2026-12-01，零 Prisma Schema 迁移）：在 `e5a70dc`（Workflow `retry_wait` 栅栏修复、Story Agent 默认模型快照冻结、SQLite WAL + `busy_timeout=5000` 与备份侧文件清理）之后，补齐了 Deep Read `budget_exhausted`/`malformed_payload` 白名单失败码透出、Deep Read 原子取消清槽与 Story Agent 取消生成、全局深入阅读报告列表（`GET /api/v1/deep-reads`）与全局待审建议队列（`GET /api/v1/story-agent-candidates`）、看板 `artifact-list`（「深入阅读报告」）区块与 Spotlight `artifact` 目标（含用户数据导出与点击直达 `#story-deep-read`）、`/organize?tab=artifacts` & `?tab=candidates` 聚合分区以及 `LiveProvider` 的 `artifacts` / `run.started.v1` / `run.cancelled.v1` SSE 主题映射。离线门禁 `db:validate`/`typecheck`/`lint:web`/3 项后端边界检查/`build`/`test`（240/240 文件，1585/1585 用例）与聚焦浏览器 E2E（`artifact-agent-loop.spec.ts`、`story-deep-read.spec.ts`、`story-agent-generation.spec.ts`、`home-board.spec.ts` 共 6/6）均通过；未跑全量 `test:browser`、`test:docker` 与真实外部 Provider。
>
> Task44（2026-11-27，已合并 `9c24cb2` 并正式关闭）：仓库目录重构全部阶段（0→1→2→3a→3b-1→3b-2→3c→4）均已合入 `master` 并清理 7 个历史 `.worktree/task44-*` 目录；落地 [ADR-0035](../adr/0035-repo-layout-and-modular-boundaries.md)、代码约定/测试入口/`AGENTS.md`/文档导航/仓库地图收口，并修复 `docker/Dockerfile` runtime 阶段缺 `openssl` 导致的 Prisma 引擎识别故障。主册 §9.1 全量清单均绿：离线门禁 `frozen-lockfile`/`db:validate`/`db:generate`/`typecheck`/`lint:web`/3 项后端边界检查/`build`/`test`（234/235 + `prisma-cli` 7/7 隔离全过）/`test:property`（3/4）/`test:e2e`（7/13）/`test:acceptance`（7/90）/`test:browser:component-lab`（64/64）/`test:browser`（72 passed, 2 skipped, 0 failed）/`smoke-node.ps1` 与 **`bun run test:docker`**（4 容器健康检查、共享卷、RSS Run 与 Feed ≥3 条）全部通过；详证见 [Task44 walkthrough](../../.agents/tasks/44-repo-layout-restructure/walkthrough.md)。未 push；真实 Provider、长时抓取与公网部署仍未验。
>
> Task43（2026-11-19，已合并 `126a501`）：Story 深入阅读 + Artifact v1 已交付并通过全仓单元/浏览器（72 passed, 2 skipped）/组件实验室（64/64）/验收（7/90）/Node E2E（7/13），详见 [Task43](../../.agents/tasks/43-story-deep-read/README.md)。更早 Task 35/36/38/39/40/42 完成补记已归档至 [history-2026-11-completed-tasks.md](history/history-2026-11-completed-tasks.md) 与 [Task36 完成历史](history/history-2026-10-task36.md)。

## 历史分册索引

历史切片与审查记录已按月/主题归档到 `PROJECT-STATUS/` 子目录(每册 ≤30 KB,封口后只读,勘误记入本文件勘误节或同级 [`ERRATA.md`](history/ERRATA.md));
主文档只保留当前快照、活跃边界与分册索引——滚动归档只切历史,不切当前状态和有效决定。

| 分册 | 覆盖范围 | 大小 |
|---|---|---|
| [history-2026-11-completed-tasks.md](history/history-2026-11-completed-tasks.md) | 2026-11-13 ~ 2026-10-08(Task 35/36/38/39/40/42 完成补记,7 段) | 5.4 KB |
| [history-2026-09-5.md](history/history-2026-09-5.md) | 2026-09-21 ~ 2026-09-18(5 节) | 3.4 KB |
| [history-2026-09-4.md](history/history-2026-09-4.md) | 2026-09-16 ~ 2026-09-15(3 节) | 5.3 KB |
| [history-2026-09-3.md](history/history-2026-09-3.md) | 2026-09-15 ~ 2026-09-11(2 节,含 2026-08-24 被取代快照原文) | 7.8 KB |
| [history-2026-09-1.md](history/history-2026-09-1.md) | 2026-09-10 ~ 2026-09-09(9 节) | 22.7 KB |
| [history-2026-09-2.md](history/history-2026-09-2.md) | 2026-09-09 ~ 2026-09-08(6 节) | 15.5 KB |
| [history-2026-09-phase1.md](history/history-2026-09-phase1.md) | 2026-09-07 ~ 2026-09-01(5 节) | 13.1 KB |
| [history-2026-08-legacy.md](history/history-2026-08-legacy.md) | 无日期 ~ (8 节，含 2026-09-15 移入的「2026-08-15 之前的历史基线」) | 12.6 KB |
| [history-2026-08-completed.md](history/history-2026-08-completed.md) | 无日期 ~ (1 节) | 12.3 KB |
| [history-2026-08-reviews.md](history/history-2026-08-reviews.md) | 2026-08-08 ~ 2026-08-15(7 节) | 15.7 KB |

## 一句话结论

Source 按 `sourceDefinitionRef + operationId + config` 创建为停用状态，再以 revision CAS activation command 启用；产品不提交 kind/enabled/fixturePath。Phase 2 十四切片及平台面四块已收口，PRD §12 前三条验收有实现、浏览器与真人证据。第四条“重分析不覆盖用户真相”涵盖 ingest 的 Entry→Story 确定性投影，已由 [ADR-0028](../adr/0028-user-truth-protection-v1.md) 纳入保护并补回归；Phase 3 Knowledge Workflow 只能产生候选 Revision。ORG-021 属 Phase 3；本轮验证见后文。

> 本条原为 2026-08-24 的 Source 身份/revision clean cutover 快照；留存注记见 [history-2026-09-5.md](history/history-2026-09-5.md)。

## 当前运维边界

- Worker Admin 的 `activePollCount` 只统计 `beginPoll` 到 `endPoll` 的 poll；`activeAttemptCount` 只统计 runtime 明确登记的真实 Attempt。Drain 等待 active poll/Attempt，deadline 到达返回 `timed_out` 且 `resourcesClosed=false`。
- `SIGINT`、`SIGTERM` 和 Admin drain 共用 WorkerRuntime shutdown 状态机；正常退出码为 0，force/failed shutdown 为 1。
- WorkflowRun 的 `sourceInstanceId`、`errorMessage` 是 durable projection 字段；来源与采集计划诊断、`GET /api/v1/runs/:runId` 仅查询 `WorkflowRun`（旧 `Run`/`Step` 表已由第 50 号迁移删除），不从 Kernel stateJson 猜错误文本。
- Durable Workflow Host 无条件启用（固定 `workflow-run`/`workflow-activity`/`workflow-completion`/`probe` 四泳道、`maxConcurrency: 4`）；旧 `IngestionWorker`/`IngestionService` 与 `COSMOS_WORKFLOW_HOST_ENABLED` 已退役（残留 env 自动忽略），3 类连通性探测由独立 `ProbeWorker`（`"probe"` 泳道）执行。Gateway、Redis、多主机和远程 Worker 不属于当前实现。
- 远端 CI 在 2026-10-08 至 2026-11-17 之间未对 `master` 推送产生运行（原因未记录）；2026-11-17 起恢复，`9f11697` 的 push 运行 5 个 job 全绿。
- 远端 `master` 当前**没有分支保护或 ruleset**（2026-09-17 用 GitHub API 核实，`branches/master/protection` 返回 404、rulesets 为空）：CI 只是事后信号，不阻止直接推送或合并；是否启用 required checks 待维护者决定。
- 产品当前 **PC 优先、不做移动端适配**（维护者 2026-09-17：移动端等 PC 端做好后再适配）：390px 页面级横向溢出检查**暂停执行**，PC/平板宽度（768/1024/1440px）继续断言；恢复条件写在 `e2e/support/viewports.ts`，恢复前先给两处溢出断言补失败现场打印（见已知不稳定用例表第 2、3 条）。
- 工具链与依赖源按 Task29 固定：Bun 1.4.2 在 packageManager、CI 与 Docker 一致；依赖源 npmmirror，不改写既有锁地址。Docker 4-service Compose 最小验收已于 2026-11-27 通过 `bun run test:docker` 实跑（runtime 阶段已补装 `openssl` 与 `ca-certificates`）。

## 当前下一步

**当前状态（2026-12-08）**：Task 35–44、运行底座三修复（`e5a70dc`）、Phase 3 产物与 Agent 控制闭环（`3ef0985`）、采集后自动理解（`d83cef0`）、持续专题工作区 `Workspace` v1、P1 `ReadState` v1、P2 后端遗留双轨清理及 P0 工作区定时自动刷新 `Workspace Auto-Refresh` v1 均已落地并通过离线门禁、全量单测、后端双进程 E2E、验收与全量浏览器回归。历史补记见 [history-2026-11-completed-tasks.md](history/history-2026-11-completed-tasks.md)。仍然有效的约束：

- 右栏 240 px 下限与首屏预算约束保留；组件文案迁移仍剩基线存量（`inline-copy-baseline.json`，只减不增）。
- Provider 删除为同步 204，有子模型则拒绝，默认 ID 不保护模型删除；默认库升级、真实公网外呼与生产部署未验。
- Task 40 独立 Worker 真实 HTTPS 组合、执行中崩溃与长压属范围外补强，未验。

下一步：推进 `SecretStore` 加密加固与 `custom` HTML 沙箱等，或按需补做真实 Provider 外呼与生产部署验收。
**2026-09-18 复核与 Phase 2 收口（2026-09-15–24）**：完整记录已移入 [`history-2026-09-5.md`](history/history-2026-09-5.md) 与 [`history-2026-09-4.md`](history/history-2026-09-4.md)。仍开着的项：

- Entity merge/dedup；批注正文字符级锚点；代码行数治理（`product-fixtures.tsx` 1192 行待组件实验室重做，其余在基线内）。
- 搜索 FTS5 语法字符全当字面文本处理（`04ecbfc`，按空白切词短语 AND）。
- **已知不稳定用例**：见[台账](../testing/known-unstable-cases.md)；Task 30/34 已修 Feed 竞态与排查 SQLite 锁；移动端 390px 断言继续暂停。
- ING-009 后置项（历史媒体回填、音视频下载实体、单条目上限、默认值 env 化）与 Phase 1 后置债（发布部署、长时抓取、非 Windows smoke、长时恢复）按既定划线保留。
- 服务端相关排序与批注 Artifact 目标留待后续；Phase 3 入口由 `agent-invocation-v1` / [ADR-0030](../adr/0030-agent-invocation-v1.md) / Task 38 & 39 交付，当前仍未实现 `neuro-agent-harness`、`nb-memory` 与 Agent Session 模型。
## 当前架构基线

以下是 v0.21 的 Phase 0/Phase 1B/1C 基线；后续需求仍可通过记录理由调整：

- 服务器部署优先的模块化单体；逻辑上分 Web、API、Worker 和一次性 Migrator。
  当前 Web 可以独立部署，API/Worker 仍共享 SQLite/Data Root，只支持同机或共享卷。
- Web 使用 React + Next.js App Router；API 使用 NestJS；UI 初步使用 Tailwind、shadcn/ui、React Hook Form 和 Zod。
- Bun 用于开发，Node 用于生产；共享包和 Worker 运行路径保持 Node-compatible。
- Prisma + SQLite 保存核心元数据、关系、任务与用户状态；FTS5/BM25、虚拟表和
  触发器通过受控 SQL Adapter 使用。SQLite WAL 与 `busy_timeout=5000` 已在连接初始化与备份恢复侧文件清理中落地（`e5a70dc`）。
- `nb-workflow@0.2.0` 已提供稳定的规范脚本/Activity replay 语义；Task 07 合入提交
  `5ce628690ab0110b0525e8ebcbacbe673ced9c55` 已接入 Prisma Backend、Blob ValueStore、
  Durable Host、固定 Ingest durable path 和 Worker Admin direct loopback。完整 parity、
  跨进程 recovery、长时 fencing、SIGTERM 活跃 Attempt deadline 和部署/真实来源验收仍
  未完成或未验证。
- TaskStore 是 SQL 中的任务权威；本地默认自适应 polling，不要求 Redis。WakeupBus/Redis
  只做可选通知，真正多主机目标是 PostgreSQL + S3/MinIO + 可选 Redis；Redis、多主机
  实现当前不存在。
- 当前 Product API 已有 catalog/公开投影路径，Worker 独占 executable；manifest-only
  边界已有代码和测试，但完整 Docker/browser/真实来源生产验收仍未完成。
- 对外合同拆成 Product Service、Worker Admin 和 Worker Gateway。远程 Worker
  使用 HTTPS long-poll；Attempt owner 由 Session/owner epoch/lease token/expiry
  的持久 tuple 决定，resume 必须 TaskStore CAS 转移并轮换 token。真实 Gateway
  尚未实现。
- 服务器、客户端、客户端与服务分离三种模式共用版本化 Service Endpoint、Command、Query、Event 和 SSE Transport；客户端不直接访问 Prisma、SQLite 或 Data Root。
- 内容寻址 Blob Store 保存原始 payload、图片和附件；Artifact Root 保存版本化生成产物，Cache Root 可重建。
- 运行日志不写入 SQLite；API、Worker、Web 分别写入 `api.jsonl`、`worker.jsonl`、`web.jsonl`，默认使用 `<Data Root>/logs`，也可由 `COSMOS_LOG_ROOT` 指定，stdout + 文件双写，7 天保留和 256 MiB 总量上限。
- 原始 Observation 不可变，外部 URL 可选；派生分析和索引可重建并保留 provenance。
- Entry 是稳定信息条目；每个 Entry 默认拥有一个主 Story，Story 使用稳定 kind 和受管理 subtype 注册表；Topic 只组织 Story。
- Workspace 保存长期体验、维护策略和交互状态；Artifact 保存不可变的版本化输出。
- Topic、Workspace、Spotlight 和 Feed 等上层体验以 Story 为内容单位，不直接使用 Entry。
- Story 聚类与相关推荐使用不同判定；第一版推荐以显式关注、BM25、Entity/关系、时间、引用、新颖性和本地反馈为主，不使用 embedding。
- Agent 自动创建 Topic 需要两个不同 Story 或明确跟踪规则；Topic 不自动过期。
- 人类、Agent 和系统均作为协作者，每次修改记录 actor、revision、理由和关联 Run。
- 第一版预算只限制全局日额度、单次 Run 的时间/token/工具调用和紧急保留预算，超预算时降级。
- TopicMaintenanceBinding、BoardPlacement、SpotlightPlacement 和 Subscription 相互独立；自动 Spotlight 使用可续期 TTL。
- Entry 可通过 evidence_for/mentions 关联多个其它 Story；Story/Topic merge 保留 canonical ID 与 alias。
- Story split 保留旧历史壳和 `replaced_by[]`；Topic v1 不使用父子层级，Topic membership 只有一个当前角色并保存 revision history。
- Story 当前表示由不可变 Story Revision 和 `current_revision_id` 维护；历史产物引用精确 Revision。
- Feed 反馈与被排序的 Story/surface 对齐；Agent 对人类确认的 Topic 成员只能提出移除建议。
- Workspace 输入是多对多 binding，可有主要锚点；Workspace Update/Run、生命周期、内容新鲜度、Placement 和 Interaction State 分开。
- Spotlight 自动策略保存分离信号、policy/version、迟滞和 TTL，人工覆盖优先。
- Workspace Update 失败/取消不替换上一成功版本；人类保护字段优先于 Agent 候选 Revision。
- Read State 使用 `last_seen_revision_id`；merge/split 的状态迁移保持 canonical 与历史壳边界。
- v1 和默认产品合同是个人本地优先，不实现多人同步、多租户或复杂权限系统。
- 当前单用户阶段知识管理者和 Agent 按最大产品权限运行，不建设审批 UI 或细粒度权限模型；未来再叠加远端/多人/不可信扩展的权限策略。
- 第一版扩展按本地可信代码处理，但继续使用 SDK/Command/Query/Event；Phase 1 从 RSS/RSSHub + fixture 开始。
- Phase 1B 的 Collector 核心只保存统一 `NormalizedIngestItem`：内容使用 `ContentKind`，作者使用允许空 `platformId` 的 `Publisher`，指标保存为 Entry 当前快照，时间使用证据优先的 `TemporalValue`；Connector 不直接访问 Prisma、SQLite 或 Blob Root。
- Bilibili v1 只支持受管 `hot`/`feed` 场景；AI HOT 只支持固定公开 endpoint 和服务 cursor。
- Ingest 通过固定 Durable Workflow（`cosmos.ingest@1`）执行，Probe 通过独立 `ProbeWorker`（`"probe"` 泳道，消费持久 `Job`）执行；两者的外部访问都只发生在 Worker，API 不执行 Connector。
- 看板优先于推送实现；推送边界仍在架构中保留。
- Phase 1 只实现一个 Entry → 一个最小 Story projection；跨来源聚类、Story merge/split、Topic 维护和完整推荐后置。
- Phase 1 直接使用 `pi-ai`；`neuro-agent-harness` 继续独立去领域化演进，稳定后再接入 Cosmos。
- Agent 调用目标通过可选 `wf.agents.invoke` Extension 映射到
  `agent.invoke@1`；Harness 负责 Invocation/Session/Profile/Model，不能持有
  Cosmos Job durable truth。
- Workflow 是主动行为核心；脚本式 Workflow 是底层执行形态，Graph/IR/Comfy 类表达转换为脚本语义，不建立第二套 Runtime。
- Ingest、Knowledge、Research、Maintenance、Delivery 和 Interaction 使用同一 Runtime 的 `kind + tags` 分类。
- Ingest 先保存 Observation/Entry/Revision/Asset；Entry → Story 由可配置 Knowledge Workflow 处理，Research Workflow 通过 Research Request/Trigger 独立运行。
- `nb-memory` 作为 Knowledge Manager 的共享长期记忆/知识库候选；Cosmos 通过 Adapter/Port 接入，不直接依赖其内部文件。
- Knowledge Manager 的 Web Chat、`cosmos cli`、多个分身和 ingest/research 参与属于后续 Phase 3 方向，不是当前 Phase 1 已实现能力。
- 个性化配置由 Agent 记忆、Cosmos 行为观察和未来其它信号生成；平台推荐流可作为候选来源，但平台推荐信号暂不进入独立偏好模型。

## 后置决定

- “分类”是稳定导航分区、自由标签，还是二者的上位概念。
- 同一 Workspace 的并发更新、重复触发合并和取消/接管语义。
- Agent 候选 Revision 的接受/拒绝界面和字段保护最小实现。
- 全局 Story 级 `ReadState` 与 Story split/merge 投影规则已随 `ReadState` v1 落地；按不同 surface 拆分的独立已读进度（若后续需要）仍留待后续。
- 显式 state migration command 的批量操作、撤销和用户确认边界。
- 文本、图片、视频、私信和历史修订的默认保留预算。
- BiliBili 更深场景、X、Telegram、公众号、QQ群以及平台条款和长期稳定性。
- 多 Board、公网摘要链接、推送渠道和跨平台发布策略。
- Source、Trigger、Workflow、Action 的产品关系已确认；更细的实现边界、版本合同和持久运行行为统一转入 Workflow Runtime Task。
- Bun 开发与 Node 生产在 Next、Nest、Prisma、Worker 和 Harness Adapter 上的完整兼容矩阵。
- Prisma/SQLite 的 FTS5 migration、触发器、Raw SQL Adapter 和未来存储替换边界。
- 三种宿主模式的认证、Service Endpoint、SSE 恢复、Blob/Artifact 访问和版本协商。
- Desktop Shell 的具体技术、安装/升级/卸载生命周期，以及 `pi-ai` 到 Harness 的迁移门槛。
- SecretStore 第一版后端，以及 Adapter SecretRef/StateStore 的具体公共接口。
- 脚本优先 Workflow API、Context、Action 调用、Child Workflow、Journal、Graph/IR 转换和 kind/tags。
- Knowledge Manager Web Chat、`cosmos cli`、多分身共享记忆和 ingest 参与的具体运行合同；当前不建设审批 UI。
- Research Request、Trigger、Research Workflow、外部渠道访问、结果重新入库和失败恢复语义。
- `nb-memory` Adapter、存储根目录、tick/instant 映射和 Node 生产兼容性。
- Agent 记忆、行为观察和未来信号生成程序可读个性化配置的 schema、更新频率和人工覆盖边界。
- Entry → Story Proposal 的自动接受门槛、用户确认界面和 StoryMembership 迁移。
- Admission、Ranking、Impression、Feedback 和 LLM 异步特征的第一版预算。

## 尚未实现

- Docker/Compose 生产部署与长时运行验收（注：2026-11-27 已通过 `bun run test:docker` 最小 4-service Compose 构建、健康检查、共享卷与 RSS Run/Feed 验收，补齐了 2026-09-23 报告中缺 Prisma 生成与 runtime 缺 OpenSSL 的两项缺陷；公网认证部署、升级回滚与长时运维仍未验）。
- 真实 RSS/RSSHub 的**长时定时抓取**与更长时间的 Worker 重启演练。真实公网 RSS 的完整采集链路已于 2026-09-18 通过验收（阮一峰源，item count 3）；跨平台 Node 由远端 CI 的 Windows Node smoke job 覆盖。
- Bilibili 登录态 feed 的限流、长期稳定性和跨环境登录态验收；feed 场景已于 2026-09-04 通过真实数据 E2E（`itemCount=20`），2026-09-22 的 Task 33 验收在同一连接下同时跑通 hot 与 feed 两个计划（各 20 items），2026-09-23 的 EXT-006 验收另跑通登录探测与匿名 `search`（20 条真实搜索结果）；限流与跨环境登录态仍未验。
- 完整的 Source/Trigger/Workflow/Action 产品配置模型；Phase 1 只把固定 Ingest Workflow 接入生产，不包含用户自定义 Workflow 编辑/安装/管理。
- **Phase 1 收口五切片（Task [`32`](../../.agents/tasks/32-phase1-closure/README.md)，合并 `cd7f7bb`，完整记录见 [`history-2026-09-5.md`](history/history-2026-09-5.md)）**：仍然有效的是 Gateway（RUN-010/011、OPS-010）改标 `Phase 3`、OPS-002 的「预算」收窄为媒体预算、`EXT-008` 与 AUT-001「删除凭据」已收口。
- Activity Host 的跨进程 durable recovery、双 Worker 长时 fencing、Worker Admin SIGTERM/活跃 Attempt deadline 和完整生产 executable registration 验收；当前代码/测试已有部分 Activity Job、lease、completion 和 direct loopback 证据，不能替代这些边界。
- 固定 `cosmos.ingest@1` parity、Source snapshot/checkpoint 的完整矩阵验收；Durable Workflow Host 已无条件开启（`COSMOS_WORKFLOW_HOST_ENABLED` 与旧采集路径已退役，3 类探测由独立 `ProbeWorker` 承担）。
- manifest-only API、executable-only Worker 和独立 Migrator 的完整生产验收；相应代码路径已有入口闭包 CI 门禁（`scripts/ci/check-entry-closure.ts`）、Node smoke、Docker 最小采集验收与行为测试（`apps/backend/test/composition/catalog-manifest-only.test.ts` 覆盖 EXT-008 前两条验收条件），但尚未完成独立生产发布与公网部署实跑——EXT-008 第三条并入本条，不在需求表单独计。
- API/DTO Draft v0.2 的 Zod schema、Product/Application/Transport 迁移、Gateway fake conformance、owner handoff、late evidence、Receipt CAS 和真实 bootstrap identity。
- SQLite WAL 与 `busy_timeout=5000` 已落地（`e5a70dc`）；多连接高并发长时压测未单独验收。
- 真实认证 Adapter 的登录生命周期**已交付**（连接承载登录态 + 探测，Task 22 切片 4a／4b）；仍未做的是**第一个真实凭证来源**（SecretRef 载体）、Checkpoint 迁移与加密-at-rest。
- 通用 Workflow 插件/管理产品面、LLM 子任务和 Proposal/Provenance。
- 推荐系统（Admission/Ranking/Impression/Feedback、推荐页、相关内容的服务端排序）；跨来源重复/转载关系只做人工标记与展示，不参与排序和去重（ADR-0022）。
- 工作区定时自动刷新、`custom` HTML 沙箱与 Agent Session。
- 推送、摘要图片和网页发布（Phase 5）；看板已随 Phase 2 交付（可配置 Board/Section/Block、Spotlight 人工固定、区块拖拽排序）。

## 验证边界（历史证据与当前未验证项分开）

**当前验证**：各历史切片验证数字见对应 Task walkthrough（**schema 变更合并后必须先 `bun run db:generate`**）。

- **公开 Asset 投影已剥离内部 Blob key**（Task [`31`](../../.agents/tasks/31-public-asset-projection/README.md)，合入 `3ded765`，见 [`history-2026-09-5.md`](history/history-2026-09-5.md)）。
- **浏览器 E2E 间歇失败**：`:539`（Task [`30`](../../.agents/tasks/30-feed-stale-response-race/README.md)）与侧栏溢出已修，其余（含 `ingest.spec.ts:119`）登记于 [`known-unstable-cases.md`](../testing/known-unstable-cases.md)；`phase2-organization.spec.ts` 已自动化指针拖拽（按 `over` 反推 position）。
- **未运行项**：真实生产发布部署、长时定时抓取与长时 Worker 重启演练。`test:property`、Node 进程 E2E、组件实验室、全量浏览器 E2E、Windows Node smoke 与最小 `test:docker` 均已于 2026-11-27 在 Task 44 阶段 4 实跑通过。

2026-08-15 前历史基线与 Spike 证据已归档至 [`history-2026-08-legacy.md`](history/history-2026-08-legacy.md)，不改动当前快照与有效决定。
