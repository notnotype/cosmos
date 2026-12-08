# Product API HTTP

## 状态

当前实现规格；后续代码变化应同步更新本文。本文是当前
`AppController` 的 HTTP/SSE 重建合同，不是 `docs/api/` 中 Draft、Planned 或 Reserved
路由的实现声明。

## 最后更新

2026-12-08（Workspace Auto-Refresh v1：`GET/POST/PATCH /api/v1/workspaces*` 开放可空 `refreshPolicy` 读写，合成入队发射 `workspace.generation_queued.v1`，零新增 HTTP 路由）。

## 组件定位

Product API HTTP 是 Nest `AppController` 对外的产品查询、Source 控制、Workflow Run
投影、诊断和 Server-Sent Events（SSE）适配层。全局 prefix 由 runtime 设置为
`/api/v1`；除根 `/healthz` 和 `/readyz` 外，本文的相对路径都拼在该 prefix 后。

Controller 调用 Application/Repository/Catalog port，不直接让客户端访问 Prisma、Blob
Root 或 Worker claim/complete 接口。Source、Run、Job、Feed、Entry、Revision、Asset 和
SSE 的共享 DTO、枚举和 Zod schema 由 [`@cosmos/contracts` 公共合同](../contracts/0001-public-contracts.md)
拥有；但本 Controller 当前还返回三类没有 contracts schema 的 HTTP 局部投影：Catalog page、
CapabilitiesResponse 和 AttemptSnapshot/AttemptPage。本文件是这些 HTTP 投影的唯一字段定义，
它们不是 `@cosmos/contracts` DTO，也没有被 `HttpCosmosClient` 封装。

### 在系统中的位置与作用
它是面向产品客户端的 HTTP/SSE 边界，位于 `AppController` 与 Application、Repository、Catalog port 之间。

### 解决的问题
它把查询、Source 控制、Run 投影、诊断和 SSE 统一投影为公开路径与状态，隔离客户端与 Prisma、Blob 及 Worker claim/complete 细节。

### 使用方式
客户端请求 `/api/v1` 下的已实现路由（健康根路径除外）；Controller 调用注入的 port，响应字段和错误按本文件及公共 contracts 解析，SSE 使用对应 event envelope。

### 典型情景
读取 Feed/Search/Story、创建或触发 Source、查询 Run/Job，或订阅 SSE 刷新页面时选择该 HTTP 接口；Draft/Planned/Reserved 路由不从本文推导为已实现。

## 分册索引

本文件是当前实现规格的参考型清单,按章节拆分为分册(每册 ≤30 KB 且 ≤9k token,封口后只读);主文档只保留状态、组件定位、非目标/边界与下方索引,行为细节按章节查阅分册。

| 分册 | 范围 | 大小 |
|---|---|---|
| [part-01](0002-product-api-http/part-01-catalog.md) | 概念与定义、外部行为、System 与 manifest catalog | 6.5 KB |
| [part-02](0002-product-api-http/part-02-sources-and-runs.md) | Source 资源、Run、Job、Attempt | 16.0 KB |
| [part-03](0002-product-api-http/part-03-content-query.md) | Content query | 14.6 KB |
| [part-04](0002-product-api-http/part-04-events-and-providers.md) | SSE events、Model provider 配置 | 4.7 KB |
| [part-05](0002-product-api-http/part-05-contracts.md) | 输入、输出、状态与持久化、状态转换、副作用、错误与降级、依赖、配置、重建验收、实现与测试锚点 | 13.6 KB |

→ 概念与定义、外部行为、System 与 manifest catalog 已归档:[part-01-catalog.md](0002-product-api-http/part-01-catalog.md)
→ Source 资源、Run、Job、Attempt 已归档:[part-02-sources-and-runs.md](0002-product-api-http/part-02-sources-and-runs.md)
→ Content query 已归档:[part-03-content-query.md](0002-product-api-http/part-03-content-query.md)
→ SSE events、Model provider 配置 已归档:[part-04-events-and-providers.md](0002-product-api-http/part-04-events-and-providers.md)
→ 输入、输出、状态与持久化、状态转换、副作用、错误与降级、依赖、配置、重建验收、实现与测试锚点 已归档:[part-05-contracts.md](0002-product-api-http/part-05-contracts.md)

## Task 42 当前合同补充

本节与 [公共 DTO 补充](../contracts/0001-public-contracts.md#task-42-当前合同补充)取代封口分册中与其冲突的默认模型、模型 Connection、Story 请求/响应说明；历史正文保留，不作为当前调用依据。以下从当前源码核对，运行验收状态见 [Task 42 本轮过程](../../../.agents/tasks/42-default-model-ui-api/walkthrough.md)。

| 方法与路径 | 当前输入与成功响应 |
| --- | --- |
| `GET /api/v1/system/config` | 200 完整 `{defaultModelId, defaultModel, storyAgentTimeoutSeconds}`；超时默认 300、整数范围 30–1800 秒；模型未设置为双 null；模型已删除时保留原默认 ID、`defaultModel:null`。模型快照不含凭证，未知价格字段省略。 |
| `PUT /api/v1/system/config` | strict `{defaultModelId?:string\|null, storyAgentTimeoutSeconds?:number}`，至少一个字段。非空 ID 长 1–200，不接受前后空白及控制字符；null 清除模型。超时为 30–1800 整数秒。省略字段保持不变，组合更新原子提交；200 仅返回本次保存字段，不返回完整模型。 |
| `GET /api/v1/config/default-model` | 已下线（404，登记于 `POST_TASK44_REMOVED_ROUTES`），改用 `GET /api/v1/system/config`。 |
| `PUT /api/v1/config/default-model` | 已下线（404，登记于 `POST_TASK44_REMOVED_ROUTES`），改用 `PUT /api/v1/system/config`。 |
| `POST /api/v1/stories/:storyId/agent-candidates` | strict `{task,sources?,modelId?}` 与必需 Idempotency-Key；不再接收 connectionId，省略 modelId 使用系统默认。202 `StoryAgentGeneration`。 |
| `GET /api/v1/stories/:storyId/agent-generations/:runId` | `runId/storyId/task/status/candidateId/errorCode`，无 connectionId；状态与候选费用补充见 [费用合同](../../../docs/api/0008-story-content-representation.md#task-42-费用合同已冻结并验收)。 |

系统配置两条路由（`GET/PUT /api/v1/system/config`）均 no-store。新输入非法为 400 `invalid_input`，选中模型不存在为 404 `not_found`，Provider 缺失或非 active 为 409 `invalid_model_selection`，未知依赖异常为 503 `dependency_unavailable`；错误只带安全 code/message，不回显底层异常。非空模型选择、Provider 检查与 singleton upsert 在同一写事务内，删除先完成则后续设置拒绝；设置先完成后仍允许删除，读取保留悬空 ID 并返回 null 模型，不承诺永不失效。清除用 upsert 写 null，不触发生成或外呼。

Story 新生成在创建任务前读取系统超时秒数并转换为 `prepared.input.budget.maxDurationMs`，冻结到新 Workflow 输入快照；配置变化不改旧任务/幂等重放。该时限仅作用于每次模型调用尝试，自动重试与退避会增加任务总耗时。新生成检查显式模型或系统默认模型存在且 Provider 为 active；未设置、模型已失效或 Provider 不可用时返回 409 `conflict`、`retryable:false`，消息引导设置可用默认模型，不创建 Run。既有幂等请求先返回原结果，不因之后默认配置失效而重复创建或拒绝读取。校验不读取凭证、不调用 Provider，也不锁定省略 modelId 的请求；Worker 仍在执行时解析默认模型，因此不承诺校验与执行间配置不会改变。其它输入和来源的 `invalid_state` 保持 400。实现及回归见 [生成控制](../../../apps/backend/src/modules/story/application/story-agent-workflow-control.ts)、[API 行为测试](../../../apps/backend/test/modules/content/content.controller.test.ts)与 [Story 浏览器流程](../../../apps/web/test/browser/story-agent-generation.spec.ts)。

Story 失败查询从相同 Story Workflow Run 下终态失败的 Activity Job 读取白名单 `errorCode`；只选码，不读/透传 `lastError`、Provider body 或内部异常。七类公开码与 `generation_failed` 见[公共合同](../contracts/0001-public-contracts.md#task-42-当前合同补充)。缺失/未知码降级，取消独立为 `cancelled`。已持久的 invocation 输出若 `finishReason=cancelled` 且保存 Activity 未收到取消信号，保存失败归为不可重试的 `timeout`；非法 proposal 归为不可重试的 `malformed_payload`。重试同一已持久输出不能重新发起模型调用。窄读口见[持久读码器](../../../apps/backend/src/modules/story/adapters/story-agent-failure-code.ts)，该接线不修改外部 Workflow completion 协议。

同一 Story Workflow 的通用 Job/Attempt 查询同样不公开自由文本：Job `result` 为空，Attempt 只使用其所属 Job 当前错误码，历史尝试无法从持久码区分时降级为 `generation_failed`，不从事件中的原始 message 推断。孤立 Activity 无法证明其 Workflow definition 时按安全读处理，Job 错误与结果固定泛化，Attempt 列表为空、单项为 404；无 Job 事件不作为 Attempt 暴露。其它 Workflow 的有父读模型保持原诊断投影。

当前 Story 费用投影：Candidate 与 Generation 的 `cost?` 复用 invocation 费用，完成提案时原值进入既有 `candidateJson`；候选读取和重启后读取不重新计价。Generation 只在 completed，候选 ID 等于 `story-candidate-${runId}`，且候选 Story ID、Story Revision ID、proposal.task 都匹配冻结输入时读取该费用。queued/running/failed/cancelled、无候选、身份不匹配或旧候选缺费用均省略字段；0 保留。候选列表的已持久化费用独立于 generation 状态，失败后孤儿候选不能归为成功 Run 费用。同一有效 fence、同一候选可幂等回放，费用变更的回放拒绝；这不承诺提交后异常的自动重试最终成功。Story 费用持久化不新增账单表、不回填旧数据；模型定价配置的新增列迁移另见下节。生产锚点：[候选完成](../../../apps/backend/src/modules/story/application/story-agent.ts)、[生成查询](../../../apps/backend/src/modules/story/application/story-agent-workflow-control.ts)、[候选持久化](../../../apps/backend/src/modules/story/adapters/story-agent-candidates-adapter.ts)；重建须覆盖身份不匹配、缺失/零、失败/取消、重启读回及幂等回放。

实现与验收锚点：[Controller](../../../apps/backend/src/modules/system/controller/system-config.controller.ts)、[Application](../../../apps/backend/src/modules/system/application/system-config.ts)、[Prisma Repository](../../../apps/backend/src/modules/system/adapters/system-config-repository.ts)、[API 行为测试](../../../apps/backend/test/modules/system/system-config-api.test.ts)、[存储行为测试](../../../apps/backend/test/modules/system/system-config-model.test.ts)。重建时须覆盖空配置、设定/清除、未知价格省略、删除时序、400/404/409/503 及错误脱敏。

## 模型定价配置当前合同

本节取代封口 Provider 分册中旧两价配置说明；精确字段、创建默认值、完整组 PATCH、快照兼容与 invocation 费用规则由 [公共合同](../contracts/0001-public-contracts.md#模型定价与调用费用当前合同)拥有。实现已落地，整体验证进行中。

| 方法与路径（均在 /api/v1 下） | 当前行为 |
| --- | --- |
| `POST /model-providers/:providerId/models` | strict 创建命令，普通四价必填，201 模型快照；缺项/非法组合为 400 invalid_input。 |
| `PATCH /model-providers/:providerId/models/:modelId` | strict expectedVersion + metadata 或完整价格组，200 模型快照；版本冲突 409 version_conflict，metadata-only 不覆盖旧价。 |
| `GET /model-providers/:providerId/models`、`GET /model-providers/:providerId/models/:modelId` | 返回同一模型配置快照，未知普通/缓存价格省略，0 保留；默认模型 GET 投影携带同一价格配置。 |

模型写请求沿用 Provider 配置的本机信任门、JSON 大小限制、Idempotency-Key 和 no-store，不因保存价格而调用 Provider。数据库新增 [独立 additive SQL](../../../apps/backend/prisma/migrations/20261111080000_task_42_cache_tiered_pricing/migration.sql) 的九列，旧两价与历史候选 cost JSON 原值保留；旧模型缓存价 NULL、币种 USD、阶梯关闭，阈值/高档 null。应用服务、Repository、默认模型和 Worker resolver 均传递配置。隔离迁移与 CRUD 的证据不代表用户数据库已迁移或已部署。

重建至少验证 POST/PATCH/list/get 和 SystemConfig 投影一致、零价与未知、metadata-only 保留、部分价格组拒绝及版本冲突；实现锚点：[模型 Controller](../../../apps/backend/src/modules/provider/controller/configured-model.controller.ts)、[模型仓储](../../../apps/backend/src/modules/provider/adapters/configured-model-repository.ts)、[默认配置仓储](../../../apps/backend/src/modules/system/adapters/system-config-repository.ts)、[Worker 模型解析](../../../apps/backend/src/modules/agent/adapters/agent-model-resolver.ts)。调用缓存/阈值边界、完整浏览器和全仓验收需分别记录，不能用局部合同检查代替。

### Story Job 与 Attempt 安全读补充

本节优先于封口分册中的通用错误原文规则。`GET /runs/:runId/jobs`、`GET /jobs/:jobId`、`GET /jobs/:jobId/attempts` 与 `GET /attempts/:attemptId` 对 `cosmos.story-agent` 只输出失败码白名单与固定安全消息，未知/缺失码为 `generation_failed`，取消无错误；Story Job `result` 始终为空，内部持久诊断不经这些路径公开。无法证明所属 Workflow 的孤立 Activity 不返回原始错误/结果，无父 Job 的 Attempt 列表为空、单项为 404。其它已识别的 Workflow 与 Probe Job 保持原诊断合同。

## Phase 3 产物与 Agent 生成控制闭环路由补充

在 Task 44 冻结的 160 条基线路由之外，以下 4 条增量路由由 `apps/backend/test/composition/api-route-table.test.ts` 中的 `POST_TASK44_ADDED_ROUTES` 显式看守（历史快照 JSON 保持只读）：

| 方法与路径（均在 `/api/v1` 下） | 输入与响应 |
| --- | --- |
| `POST /stories/:storyId/deep-reads/generations/:runId/cancellations` | 200 `DeepReadGeneration`（`status: "cancelled"`）；同事务校验 Run 归属、未发布 Revision，调用 `cancelWorkflowRunInTransaction` 并清理 `Artifact.activeRunId`/`activeStartedAt`；已发布或 `completed`/`failed` 报 409，重复取消幂等返回 `cancelled`，不存在或不归属报 404。 |
| `GET /deep-reads` | 可选 query `limit`（缺省 20，严格整数 1..100，非法 400）；200 `DeepReadArtifactList`（按 `updatedAt desc, id desc` 排序，不含 `sections` 与来源正文）。 |
| `POST /stories/:storyId/agent-generations/:runId/cancellations` | 200 `StoryAgentGeneration`（`status: "cancelled"`）；校验 `cosmos.story-agent` Run 与 `storyId` 归属（否则 404），`completed`/`failed` 报 409，重复取消幂等返回 `cancelled`。 |
| `GET /story-agent-candidates` | 可选 query `status`（`pending`/`accepted`/`rejected`）与 `limit`（缺省 50，严格整数 1..100，非法 400）；200 `StoryAgentCandidateList`（按 `createdAt desc, id desc` 排序，批量投影 `storyTitle` 与实时 `sourceStatus`）。 |

- **Deep Read 失败码透出**：`GET /stories/:storyId/deep-reads/generations/:runId` 保留先查 `failed_terminal` Activity Job 的逻辑；无命中且 `WorkflowRun` 状态为 `failed` 时，按白名单精确匹配 `WorkflowRun.errorMessage` 透出 `budget_exhausted` 与 `malformed_payload`，其余文本仍降级为 `generation_failed`。
- **看板与 Spotlight 扩展**：`POST /board-blocks` 接受 `type: "artifact-list"`（config 白名单 `{ limit? }`）；`POST /spotlight-placements` 接受 `targetType: "artifact"`（缺失返回 404 `ArtifactNotFoundError`，同 `(boardId, targetType, targetId)` 幂等），`GET /spotlight-placements` 与 `GET /exports/user-data` 经 `BoardTargetReaderPort` 批量解析最新 `ArtifactRevision.headline`（无版本回退 Story 标题）与 `targetStoryId`（不引入 `board -> story` 模块耦合）。

## Workspace v1 路由补充

持续专题工作区 `Workspace` v1 由独立第 13 业务模块 `apps/backend/src/modules/workspaces/` 的 `WorkspacesController` 提供 11 条路由（全站控制器由 18 增至 19，均登记于 `apps/backend/test/composition/api-route-table.test.ts` 的 `POST_TASK44_ADDED_ROUTES`）：

| 方法与路径（均在 `/api/v1` 下） | 输入与响应 |
| --- | --- |
| `GET /workspaces` | 可选 query `limit`、`kind`；过滤未软删工作区按 `updatedAt desc` 返回 200 `WorkspaceList`（摘要含可空 `refreshPolicy`）。 |
| `POST /workspaces` | strict `CreateWorkspaceCommand`（校验绑定目标存在、单主锚点及可选 `refreshPolicy`），201 返回 `WorkspaceDetail`。 |
| `GET /workspaces/:workspaceId` | 返回 200 `WorkspaceDetail`（含绑定目标标题/可用性、`refreshPolicy`、最近 ≤50 条版本摘要、`currentRevision`、独立 `interactionState` 与实时计算的 `freshness`）；软删或缺失 404。 |
| `PATCH /workspaces/:workspaceId` | strict `UpdateWorkspaceCommand`（`expectedRevision` CAS，支持单独更新 `refreshPolicy` 或传 `null` 清除），200 `WorkspaceDetail`；版本冲突 409，缺失 404。 |
| `POST /workspaces/:workspaceId/removals` | 软删工作区（200 `WorkspaceCommandAck`）；若存在非终态 `activeRunId` 则返回 409 阻塞删除。 |
| `PUT /workspaces/:workspaceId/bindings` | strict `ReplaceWorkspaceBindingsCommand`（`expectedRevision` CAS，校验目标存在与单主锚点），200 `WorkspaceDetail`。 |
| `PUT /workspaces/:workspaceId/interaction-state` | strict `UpdateWorkspaceInteractionStateCommand`（独立 `expectedRevision` CAS，不改写 `Workspace.revision` 与报告版本），200 `WorkspaceInteractionState`。 |
| `POST /workspaces/:workspaceId/generations` | 必需 `Idempotency-Key` 与可选 `{ modelId? }`；同键同 hash 重放原 Run、同键异 hash 或槽位占用 409；0 可用正文源或缺有效模型在入队前返回 400 `invalid_configuration`；成功返回 202 `WorkspaceGeneration`。 |
| `GET /workspaces/:workspaceId/generations/:runId` | 校验 `workspaceId` 与 `cosmos.workspace-synthesis` 归属（否则 404），返回 200 `WorkspaceGeneration`（已发布版优先，失败透出白名单 `errorCode`）。 |
| `POST /workspaces/:workspaceId/generations/:runId/cancellations` | 单事务取消未发布活动 Run 并原子清零 `activeRunId`，返回 200 `WorkspaceGeneration`（`cancelled`）；已发布或终态 409。 |
| `GET /workspaces/:workspaceId/revisions/:revision` | 返回指定版本号的 200 `WorkspaceRevisionDetail`；缺失或不归属 404。 |

- **跨模块只读解析边界**：`board` 与 `system` 不反向依赖 `workspaces`；`POST /board-blocks`（`type: "workspace-list"`）、`POST /spotlight-placements`（`targetType: "workspace"`，缺失 404 `WorkspaceNotFoundError`）、`GET /spotlight-placements` 与 `GET /exports/user-data` 均通过组合根 `apps/backend/src/composition/target-readers.ts` 中的 `BoardTargetReaderPort` / 导出目标解析器只读查询未软删 `Workspace.title`。
- **自动刷新与入队事件边界**：定时刷新复用意有 11 条工作区路由，不新增 HTTP 端点；无论是手动调用 `POST /workspaces/:workspaceId/generations` 还是 Worker 定时调度入队，均在入队事务内发射 `workspace.generation_queued.v1`（`aggregateType: "Workspace"`、非空 `workflowRunId`、固定 `idempotencyKey: "workspace.generation_queued.v1"`）供 SSE 订阅消费。

## ReadState v1 路由补充

Story 阅读状态追踪 `ReadState` v1 沿用既有 `organize` 模块的 `OrganizeController`（全站仍为 13 模块、19 控制器），由 `PrismaReadStatesAdapter` 与共享原语 `apps/backend/src/shared/primitives/read-state.ts`（`toStoryReadStateSnapshot`，供 `organize`/`content`/`story`/`topics` 消费）支撑，4 条新增路由均已登记于 `POST_TASK44_ADDED_ROUTES`：

| 方法与路径（均在 `/api/v1` 下） | 输入与响应 |
| --- | --- |
| `GET /read-states` | 可选 comma-separated query `storyIds`，返回 200 `ReadStateList`。 |
| `POST /read-states` | strict `MarkStoryReadCommand`；当 `lastSeenRevisionId` 已匹配时幂等返回且不重复发出 `DomainEvent`，否则发出 `read_state.marked_read.v1`。 |
| `POST /read-states/removals` | strict `MarkStoryUnreadCommand`；幂等删除并返回 `UserOrganizationAck`，发出 `read_state.marked_unread.v1`。 |
| `POST /read-states/batch` | strict `BatchMarkStoriesReadCommand`；单事务批量 upsert 返回 `BatchMarkStoriesReadResult`，仅当 `updatedCount > 0` 时发出 1 条 `read_state.batch_marked_read.v1`。 |

- **查询与保存视图**：`GET /feed` 与 `GET /search` 支持 4 态 `readStatus` SQL 过滤并批量投影 `readState`；`SavedView` 持久化可空 `readStatus`（`workspaces` 同步透传 `saved_view.readStatus`）。
- **Merge / Split 与导出**：Story Merge（`story-organization-writer.ts`）中未读 canonical 继承被合并 Story 的 `StoryReadState`（自然投影为 `updated`，发出 `read_state.merged.v1` `mode: "moved"`），已读 canonical 保留原记录并清理旧记录（`mode: "deduped"`）；Story Split（`POST /stories/:storyId/user-state-migrations`）支持可选 `readState: true`（`moved`/`deduped`，支持撤销还原）。`GET /exports/user-data` 增补 `counts.readStates`、`data.readStates`（第 8 类用户真相）及悬空 `storyId` 目标解析。

## 非目标/边界

- `docs/api/0002-product-service-api.md` 与 `0003-product-dtos.md` 中标为 Draft/Planned/
  Reserved 的 routes、plugins、connections、settings、workflow cancellation/signals、
  Gateway、Worker discovery 和远程执行均不是本文实现。
- 模型配置的 Provider 删除没有采用 `docs/api/0009-provider-model-configuration.md` 原设计的 202 OperationSnapshot，而是同步 `DELETE` + 204；`GET /model-providers/:id/connections`（编辑前受影响连接查询）明确不实现，改由 Web 用连接列表与模型列表自行聚合。
- 当前没有 Product API 的认证/授权、用户会话、CSRF、HTTPS、Range/ETag 目标合同或
  upload endpoint。
- Controller 不提供 Job claim/renew/complete、lease token 管理、Kernel journal 或
  arbitrary Workflow input API。
- 浏览器/e2e、Docker、真实 RSS/Bilibili/OpenCLI、跨进程 recovery 和多主机行为未由
  本文宣称已验证。
