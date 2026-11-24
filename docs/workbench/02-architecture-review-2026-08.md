---
parent: docs/workbench/README.md
range: 2026-08-08 用户视角架构审查与边界讨论
sealed_at: —
tags: [workbench, context, architecture-review]
tokens: 5200
---

# 工作台分册 02：2026-08-08 架构审查记录

## 2026-08-08：从用户角度的架构审查

> 本节记录本轮讨论形成的共同方向。除非明确标为“已确认”，否则仍属于待实现验证的架构建议，不等同于当前代码已经具备的能力。

### Run、Activity、Job、Attempt、Step、Domain 与 DomainEvent

- `Domain` 是业务领域层，不是数据库表；负责稳定身份、业务规则和可重建的领域计算，不依赖 Prisma、Nest 或 Next。
- `Run` 是一次完整 Workflow 的执行记录，例如“每 30 分钟抓取一次 Bilibili 动态”。
- `Activity` 是 Run journal 中一次需要稳定识别和恢复的交互，例如查询、Action 调用、等待、计时器或子 Workflow。
- `ActionDefinition` 是 Activity 调用的版本化能力合同；它不是某一次执行。
- `Job` 是宿主为执行 Activity 创建的可领取任务，`Attempt` 是 Worker 持有 lease 的一次实际尝试。
- `Step` 是可选的逻辑分组和 UI 投影，例如“拉取”或“入库”，不再是 Workflow 恢复所必需的底层原语。
- `DomainEvent` 是已经发生的事实，例如 `entry.created`、`run.succeeded` 或 `job.failed_terminal`，用于审计、SSE 和后续 Workflow 触发；它不代替领域状态，也不是完整 Event Sourcing。
- 当前已经有脚本优先的 Durable Workflow Runtime、Prisma Store、Run/StepRun/Action Job、等待/子 Workflow、Outbox、lane/priority、租约恢复和固定 `cosmos.ingest@1` 生产接线。API 手动触发与 schedule 走同一个 Ingest Workflow；Probe 及兼容路径仍使用旧 Source Job。通用自定义 Workflow 的稳定 API、插件加载和产品配置尚未完成。

### 数据库与扩展边界

- 数据库是事实、状态、历史和用户真相的持久中心，但不是插件公共合同；插件和 Agent 不直接依赖 Prisma 表。
- 原始 Observation、Entry、EntryRevision、Asset 和用户确认属于持久真相；FTS、分类、关系、推荐特征和 LLM 结果通常属于带 producer/version/evidence 的派生投影。个性化程序配置暂不要求逐字段复制这套 provenance 账本，以免把配置层做成分析结果账本。
- 运行时采用“状态表 + 持久 DomainEvent + 可重建 Projection”，不把所有业务状态压缩到事件日志或任意 JSON 中。
- 外部生产者、Adapter、Connector 和 Cosmos 内部 Action 需要通过版本化 Command、Query、Event、Capability 和 Service Endpoint 访问核心能力。

### Producer、Adapter、Source 与采集计划

- “Producer/Provider”表示外部平台或数据提供者，例如 Bilibili、RSS、AI HOT。
- “Adapter/Connector”表示把某个 Provider 接入 Cosmos 的代码；它负责认证协议、外部读取、标准化和平台特有错误处理。
- Phase 1B 的 `IngestConnector` 是按 `Source.kind` 解析的运行时边界，负责配置校验、外部读取、标准化输出和 cursor，不直接写 Prisma、SQLite 或 Blob。`SourceOperation` 是未来在同一 Provider 下区分多个采集操作的粒度，不是当前用户配置字段。
- `SourceDefinition` 描述一种可用来源或操作；`SourceInstance` 表示用户配置好的具体采集目标。
- 用户界面可以把 `SourceInstance + Trigger + WorkflowBinding` 组合展示为“采集计划”，但不应让用户直接配置 Worker。
- 一个连接可以复用多个采集计划。例如同一个 Bilibili 账号可以有“动态每 30 分钟”和“推荐流每 2 小时”两个独立计划；它们分别拥有游标、错误、预算、发现上下文和重试边界。

### 凭证与适配器状态

- 当前建议由 Cosmos 提供统一 `SecretStore`；Adapter 负责登录协议和凭证格式，但不自行决定凭证的持久化位置。
- `ConnectionInstance` 保存平台、账号、授权范围、状态和 `SecretRef`；Cookie、Token、Refresh Token 不进入普通配置、Job payload、DomainEvent 或日志。
- Adapter 运行时只获得能力受限、短生命周期的凭证租约。
- Cosmos 同时提供命名空间化、版本化的 `ConnectorStateStore`，保存 cursor、ETag、分页 token、速率状态等非秘密状态；Adapter 可以定义状态 schema，但 Cosmos 负责生命周期、备份、并发和恢复。
- OpenCLI/Browser Bridge 当前可以作为外部登录态管理例外，Cosmos 只保存 profile 引用；长期仍需要将其映射到统一 Connection 合同。

### Trigger、Workflow 与 Worker

- `Trigger` 负责判断何时或因何启动，`Workflow` 负责组织过程，`Action` 负责提供单项能力，`Worker` 只负责可靠执行持久 Job。
- 推荐的执行关系为：

```text
Connection / CollectionPlan
  -> Trigger
  -> WorkflowDefinition@version
  -> WorkflowRun
  -> Journal / Activity
  -> ActionDefinition
  -> Job
  -> Attempt + Lease
  -> Worker / Adapter
```

- 未来 Workflow 需要支持顺序、条件、foreach、fan-out/fan-in、等待输入、取消、重试、预算和子 Run；LLM 派发的研究任务也必须通过同一运行时创建子 Job，而不是绕过 Worker 进入内存队列。
- 当前 `scheduleIntervalMs` 放在 Source 配置中只是 Phase 1 简化实现；长期应由持久 Trigger 表达频率、时区、错过执行策略、并发策略和限流。
- Workflow 是 Cosmos 的主动行为核心，但不是领域事实本身。Run、Activity、Job、Attempt、ActionDefinition、Trigger 和持久事件围绕同一个执行合同协作；Step 只作为可选投影。
- 运行控制采用 `Job + Workflow` 组合：Job 是持久执行单元，Workflow 负责组织步骤、分支、等待、子任务和收口。
- 脚本式 Workflow 是最底层、最灵活的执行形态；Graph/IR/Comfy 类表达属于上层编排格式，可以转换为脚本式 Workflow 语义。它们不建立第二套执行 Runtime。
- `nb-workflow` 是规范的脚本执行 Kernel，拥有 Activity path/fingerprint、replay、并发、等待和恢复协议；持久化通过可选 Backend/Port 组合。
- Cosmos Workflow Host 提供持久 Backend、TaskStore、Job/Attempt/Lease、Outbox、Worker 和领域事务；Cosmos 不再长期维护第二套脚本 replay 内核。
- `TaskStore` 是任务权威，`WakeupBus` 只负责唤醒 Worker。Worker 收到通知后仍必须回 TaskStore 正式 claim，不能由通知消息决定 Job 归属或终态。
- `neuro-agent-harness` 不进入 `nb-workflow` Core。Agent 能力通过可选扩展映射到版本化 ActionDefinition；Harness 负责 Agent Invocation、Session、Profile 和 Model Runtime，Cosmos 继续持有 Workflow/Job durable truth。
- 当前实施门禁是先在独立任务中稳定 `nb-workflow` 的 Kernel API 和 conformance，
  再参考 Task 04 Spike 的持久恢复证据与 `docs/api/` Draft v0.2 实现 Cosmos
  Worker/Host。Worker Admin 在本地 Worker 稳定后实现，远程 Worker Gateway
  继续后置；当前不继续扩展 Cosmos 的平行 replay 内核。
- Workflow 可以使用轻量 `kind + tags` 分类，但所有分类共用同一 Runtime。当前建议的 kind 包括 `ingest`、`knowledge`、`research`、`maintenance`、`delivery`、`interaction` 和 `custom`。
- 当前固定 Ingest 的生产链路是
  `cosmos.ingest@1 → source.fetch@1 → library.ingest@1[] → source.checkpoint@1`。
  每个领域写入同时验证 Workflow Run lease 与 Action Job lease；Run 保存定义、
  `SourceExecutionSnapshot`、cursor/checkpoint revision、trigger 和 correlation
  快照；`source.fetch@1` 只读取 Run 中的 Source 配置，不在执行时重新查询当前
  Source。Source checkpoint 使用单调 revision/CAS，过期的并发 Run 只能留下
  可追溯 Observation，不能回滚较新的 cursor。
当前主线 Worker 能力边界：

- `packages/worker-admin` 当前提供进程内 `WorkerCapabilitySnapshot`，包含 lane、通用能力和 manifest evidence；这些信息来自本进程配置，不是持久注册或跨进程 owner。
- 当前 `master` 没有持久 `WorkflowWorkerRegistration`、Registry/能力投影 Prisma 模型、TTL 注册生命周期、`GET /api/v1/workflow-workers` 或 `no_capable_worker` evaluator/projection。`Worker Admin.status().registrationGeneration` 固定为 `null`。
- 完整注册表与能力投影在本仓库找不到实现：`packages`/`apps`/`plugins` 的代码里 0 命中，`git log --all -S` 在代码路径上也是 0 次提交；仓库既无 `WorkflowWorkerRegistration` 模型，也无对应 migration。归档 Round 78–97 只是当时的文字记录，不能作为实现证据，未来恢复该方向必须在当前基线上重新实现和验收。
- 当前实现合同以 [`docs/spec/runtime/0003-worker-admin.md`](../spec/runtime/0003-worker-admin.md) 为准；未来恢复 Worker Registry 时，必须在当前主线上重新建立持久模型、API 和行为验收。

### Entry、Story 与知识 Pipeline

- 当前 Entry → Story 是保守的单 Entry Story projection，用于先保证可阅读，不代表完成了跨来源事件聚类。
- Ingest 本身是一种 Workflow，但事实入库的核心事务由 Cosmos Application Layer 保证；外部来源事实不等待 LLM。
- Entry → Story 是可由用户或 Agent 配置的 `knowledge` Workflow。可以“所有 Entry 分批走 Agent”，也可以“脚本策略先处理，难以决策、强相关或重要内容再升级给 Agent”。
- 推荐保留两条路径：
  - 同步事实路径：Workflow/代码完成标准化、去重、证据保存、Revision 和最小 Story 创建，不依赖 LLM。
  - 异步知识路径：可配置 Workflow 召回候选，规则/模型/LLM 生成分类、聚类、实体、关系、重要性和紧急性建议。
- LLM 不直接改写 Observation 或最终用户真相；它生成带输入 Revision、模型/版本、置信度、Evidence 和 Run 的 `AnalysisResult/Proposal`，再由 Policy 自动接受、进入候选或请求用户确认。
- LLM 可以担任“知识管理员”或研究规划者，但数据库、Runtime、Capability 和预算仍是权威；当前单用户阶段不建设审批 UI。LLM 请求多个平台搜索时，只能调用已注册且可用的 Adapter/Action。
- 未来跨来源 Story 需要 `StoryMembership`、候选聚类、merge/split 历史和可审计的证据引用；不能只依赖当前 `Entry.storyId`。
- Research 不直接耦合到 Ingest。知识分析可以产生紧急、需要研究或来源冲突等信号，再创建持久的 `ResearchRequest`（名称待定），由 Trigger 启动独立的 `research` Workflow。
- Research Workflow 可以同时查询 Cosmos 信息库并访问已配置的外部渠道；新发现仍重新经过 Observation → Entry，而不是直接写入 Story。

### 知识管理者与个性化配置（草案）

- 知识管理者是用户与 Cosmos 交互的高权限系统角色，可以代替用户执行 GUI 中可执行的操作；它仍通过 Service/Workflow/Capability 边界运行，不直接写数据库或绕过外部副作用控制。
- 用户入口包括 Web GUI 内的直接聊天，以及 `cosmos cli`。两者调用同一组版本化 Command、Query、Workflow 和 Event 合同。
- 知识管理者不是一个 Session。系统可以有多个聊天、ingest、研究或其它专业分身，它们共享同一个 `nb-memory` 长期记忆与知识库。
- `nb-memory` 适合作为知识管理者的共享记忆/知识库；Cosmos 负责信息库、行为观察、运行时和外部能力。对应调研记录见 [`docs/research/2026-08-08-nb-memory-research.md`](../research/2026-08-08-nb-memory-research.md)。
- ingest 过程中可以调用知识管理者进行知识点细究、补充研究或生成 Proposal；需要外部平台搜索时，知识管理者必须通过已注册且可用的 Adapter/Action 创建持久子 Job。
- 个性化配置的当前方向是：`Agent 记忆 + Cosmos 观察到的用户行为 + 未来其它信号 -> 程序可读的配置`。当前不设计逐字段 producer/version/evidence，也不把平台自身推荐信号作为独立偏好模型。

### 推荐系统

- 外部平台的推荐流可以是候选来源，但不等于 Cosmos 的最终推荐，也暂不作为独立的 Cosmos 用户偏好信号建模。
- Cosmos 推荐采用两道决策：
  - `Admission`：是否值得保存到信息库。
  - `Ranking`：当前是否值得在某个 Feed/Board surface 展示。
- 代码负责硬过滤、时间、新颖性、来源质量、去重、多样性、预算和模型不可用时的降级。
- LLM 可以异步生成主题、实体、质量、重要性、紧急性和小规模 rerank 特征，但普通 Feed 不应依赖在线 LLM。
- 后续需要持久化 `Candidate`、`FeatureValue`、版本化 `RecommendationPolicy`、`RecommendationDecision`、`Impression`、`Feedback` 和 `ReadState`，并保留排序原因。

### 当前完整性判断

- Phase 1 的采集、持久化、搜索和离线阅读基础已经足够继续验证。
- 面向高扩展产品的连接管理、通用自定义 Workflow 产品面、知识处理、Story 多成员关系和推荐反馈闭环尚未完整实现。
- 在继续增加大量平台 Adapter 前，优先补齐 `Connection/Secret/State`、脚本优先的 Workflow API、通用 Job/子任务和 Proposal/Provenance 合同。
- 知识管理者与 `nb-memory` 的共享记忆接入方向已确认，但 Adapter、行为观察到程序配置的转换和 Web/CLI 入口尚未实现。
- 当前已发现的实现边界需要在扩展更多 Workflow/Adapter 时继续收口：
  - 固定 Workflow Ingest 已用双 lease fencing 保护 Observation、Entry/Revision、
    Asset、FTS、DomainEvent/Outbox 和 checkpoint，并验证旧 Worker 接管后不能写入；
    其它未来领域 Command 必须复用该 fence，旧兼容 Ingest 路径尚未删除。
  - 无 URL fallback identity 已包含规范化 `sourceLocator`；有条目级稳定 locator
    时可以把来源修订归入同一 Entry。若 Adapter 只能提供页面级 locator，fallback
    仍会包含规范化内容，正文修改可能生成新 Entry。后续需要显式
    `identityStrength`、`identityVersion` 和 `identityBasis` 合同，不能把弱
    fallback 误报成稳定外部身份。
  - 固定 Ingest 已保存 `manual`/`schedule`、Workflow ref 和 Action command key；
    关注账号、推荐流、搜索、公告监控和 Research 仍需由未来采集计划提供更完整
    discovery context。
  - 当前 Prisma `SourceInstance` 仍是 Phase 1 的简化 Source；Connection、多个
    采集计划、Trigger/Workflow binding 和 StateStore 尚未建模，checkpoint 仍按
    SourceInstance 维护。
  - Workflow Run 已保存定义、输入、correlation、开始/结束时间和 budget 快照；
    当前 Ingest 还会保存独立 Source execution snapshot。相同幂等键重放复用首次
    Source/cursor 输入，不读取后来修改的配置。
  - Source checkpoint 已有 revision/CAS，较旧并发 Run 不会覆盖较新 cursor；完整
    Connection/多采集计划上线后，revision 必须迁移到各计划独立的 StateStore。
  - 当前 Ingest journal 会在 Job、Action Invocation、Step output 和后续 Action
    input 中重复保存 page/item；fixture 规模可接受，扩展大 Feed 或二进制来源前
    必须设计 value/reference、Blob/Artifact 引用和 journal retention。
- capability projection retirement、registration replacement 和 `registrationGeneration` 只属于归档 WIP 的目标/历史实现，不是当前 `master` 能力；当前主线仍需在未来恢复 Worker Registry 时重新建立并验证同一 Data Root 内的原子保护。
