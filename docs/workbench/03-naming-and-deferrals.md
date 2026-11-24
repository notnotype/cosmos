---
parent: docs/workbench/README.md
range: 命名结论 1-45、初步技术形态与后置事项清单
sealed_at: —
tags: [workbench, context, naming, deferrals]
tokens: 3150
---

# 工作台分册 03：当前命名结论、技术形态与后置事项

## 当前命名结论

1. 用户可读的最小内容单元使用“信息条目 / Entry”，不使用“原始报道”作为总称。
2. 上层规范内容单元使用 `Story`，并通过 kind 区分 event、document、media、thread；event Story 才表示同一事件聚类。
3. 长期、主观、目的驱动的聚合使用“话题 / Topic”，正式替代 `Subject`。
4. `Timeline` 是视图模板，`Spotlight` 是展示角色，二者都不是内容聚合类型。
5. `Workspace` 正式替代 `Feature`；界面根据 kind 使用“栏目”“专题”“学习计划”或“工作区”。
6. `Artifact` 保留，专门表示可追溯、版本化的生成结果。
7. 每个 Entry 默认拥有一个主 Story，单 Entry Story 是合法状态；Topic 只收录 Story。
8. Agent 自动创建 Topic 需要至少两个不同 Story，或命中用户明确跟踪规则。
9. 第一版相关推荐不使用 embedding。
10. Topic 不自动过期；人工归档后置。
11. 第一版预算保持简单：全局日预算、单次 Run 上限和紧急保留预算；复杂继承、公平调度和借用后置。
12. Story kind 保持少量核心集合，细分使用受管理、可扩展的 subtype。
13. 一个 Entry 只有一个主 Story，但可以作为证据关联多个其它 Story。
14. Story/Topic merge 保留旧 ID alias、历史 revision 和可审计 merge 记录。
15. Story subtype 通过受管理注册表扩展，核心 kind 合同保持稳定。
16. Story split 保留旧 Story 历史壳，并用 `replaced_by[]` 指向后继 Story；旧 ID 不会被模糊重定向。
17. v1 不建立 Topic 父子层级；Topic 间联系使用 Relation、标签或 Workspace/Board 组织。
18. Topic 成员关系只有一个当前角色，历史角色和修改过程保存在 revision history。
19. Story 使用不可变 Revision 和当前 Revision 指针；历史报告固定引用当时的 Revision。
20. Feed 的曝光与主要反馈以 `(用户, Story, surface)` 为粒度，展开信源后再记录 Entry 交互；收藏和批注可明确指向 Story 或 Entry。
21. Agent 可直接移除未被人类确认的自动 Topic 成员；人类明确加入或确认的成员需要提出移除建议，所有移除保留可恢复历史。
22. Workspace 可以绑定多个 Topic、Story、查询或集合，并可有一个主要锚点。
23. Spotlight 使用分离信号、版本化 policy、迟滞阈值和 TTL；人工固定或排除覆盖自动策略。
24. Workspace Update/Run 表达 Agent 的更新执行状态，不与 Workspace 身份、生命周期、Board Placement 或 Interaction State 混为一个字段。
25. Workspace Update 失败/取消保留上一成功版本，成功时原子发布候选内容。
26. 人类接受的字段保护优先于 Agent 自动更新。
27. `last_seen_revision_id` 只增加“有更新”投影，不抹掉已读历史。
28. merge 解析当前状态到 canonical；split 通过显式 migration，不自动扇出状态。
29. Spotlight 人工覆盖绑定具体 Placement，直到用户解除。
30. v1 和默认产品合同面向单个本地用户；未来协作保留 actor/revision 扩展位。
31. 当前单用户阶段知识管理者和 Agent 按最大产品权限运行，不建设审批 UI 或细粒度权限模型；未来再叠加远端/多人/不可信扩展的权限策略。
32. 第一版不建设细粒度权限 UI 或不可信插件沙箱，只运行本地可信扩展。
33. Phase 1 首条真实 Connector 使用 RSS/RSSHub，并配套 fixture Connector。
34. 运行控制采用 `Job + Workflow` 组合；脚本式 Workflow 是底层执行形态，Graph/IR/Comfy 类表达转换为脚本语义并落到同一持久 Runtime。
35. 知识管理者是共享 `nb-memory` 之上的高权限系统角色，可以通过 Web Chat、`cosmos cli` 和 ingest/research Workflow 参与系统操作；它不是单一 Session。
36. 个性化配置由 Agent 记忆、Cosmos 观察到的用户行为和未来其它信号共同生成；当前不要求逐字段 provenance，也不独立建模平台推荐偏好信号。
37. Workflow 是 Cosmos 的主动行为核心；Ingest、Knowledge、Research、Maintenance、Delivery 和 Interaction 使用同一 Runtime，并通过 `kind + tags` 做轻量分类。
38. Ingest 本身是一种 Workflow；事实入库不等待 LLM。Entry → Story 是可由用户或 Agent 配置的 Knowledge Workflow。
39. Research 不直接耦合 Ingest；分析信号创建 `ResearchRequest`（名称待定），由 Trigger 启动独立 Research Workflow。
40. Research Workflow 可以查询 Cosmos 信息库并访问外部渠道；研究结果重新经过 Observation → Entry，不直接写入 Story。
41. `Activity` 是 Workflow journal 的恢复单元；`ActionDefinition` 是能力合同；`Job` 是可领取任务；`Attempt` 是持有 lease 的一次执行；`Step` 只是可选逻辑/UI 投影。
42. `nb-workflow` 拥有规范脚本语义，Cosmos Workflow Host 拥有持久 TaskStore、Job/Lease、Outbox 和领域事务；两者不平行实现 replay。
43. `TaskStore` 是任务状态和 lease 的唯一真相；`WakeupBus` 是可选通知层，不能成为第二套任务权威。
44. `CollectionPlan` 正式表示 Connection/Source Operation、Trigger、Workflow、checkpoint、预算和重叠策略组成的用户可见采集计划。
45. 实施顺序固定为先稳定 `nb-workflow`，再以 Task 04 Spike 和 Worker API Draft
    作为输入实现 Cosmos Worker/Host；Worker Admin 与远程 Gateway 不先于本地
    Worker 的 Kernel convergence。

## 技术与运行形态（初步）

> 2026-08-07。本节记录已经确认、但明确允许在真实实现后调整的技术方向。

- Web 使用 React + Next.js App Router；API 使用 NestJS；脚本优先的 Workflow 和 Job 由独立 Worker 运行。开发使用 Bun，生产使用 Node，面向生产的共享代码保持 Node-compatible，不把 Bun-only API 变成领域或公共合同。
- 初始数据层使用 Prisma + SQLite；FTS5/BM25、虚拟表、触发器和其它 SQLite 专用查询可以通过受控 SQL Adapter 实现。Prisma、SQLite 和搜索实现都不是不可替换的领域合同。
- 服务器部署是第一优先级；产品同时保留客户端模式和客户端与服务分离模式。三种模式共用 versioned Command、Query、Event 和 Service Endpoint 合同，客户端不直接访问 Prisma、SQLite 或 Data Root。
- Desktop Shell 只负责承载 UI、连接本地或远程服务并管理必要的本地生命周期；具体选择 Tauri、Electron 或其它壳后置，不让壳概念进入领域模型。
- 当前 Agent 使用量较少，Phase 1 可以直接使用 `pi-ai`。`neuro-agent-harness` 作为独立项目持续演进；稳定后再通过 `ModelRuntime`、`SessionStore`、Profile 和 Capability Adapter 接入 Cosmos。
- Harness 的 TSX Profile、领域无关常用工具（例如 `read`）和 SSE Transport 可以逐步吸收，但 NeuroBook 专属 Profile、Workspace、路径、配置和 watcher 不进入 Core；sidecar 不属于 Harness 核心职责，旁路执行由 Workflow 组合。
- shadcn/ui 使用官方 skill 和 CLI，组件代码归项目源码所有；skill 只约束组件查询、文档、组合、样式和更新流程，不是 Cosmos 的领域依赖。

## 后置事项

1. 同一 Workspace 的并发更新、重复触发合并和取消/接管语义。
2. Agent 候选 Revision 的接受/拒绝界面，以及字段保护的最小实现。
3. `updated_since_last_seen` 在不同 surface、Story split 和 Story merge 后的投影规则。
4. 显式 state migration command 的批量操作、撤销和用户确认边界。
5. Bun 开发与 Node 生产在 Next、Nest、Prisma、Worker 和 Harness Adapter 上的兼容矩阵。
6. Prisma/SQLite 的 FTS5 Migration、触发器、Raw SQL Repository 和未来存储替换边界。
7. 服务器、客户端和客户端与服务分离模式的认证、Service Endpoint、SSE 恢复和 Blob/Artifact 访问合同。
8. Desktop Shell 的具体实现、Node sidecar 生命周期和安装/升级/卸载行为。
9. `pi-ai` 直接接入到 Harness `ModelRuntime` 的迁移门槛，以及 NeuroBook Harness 与独立 Harness 的行为差异。
10. SecretStore 第一版后端，以及 Adapter 访问 SecretRef/StateStore 的公共接口。
11. 一个 Connection 下多个 SourceInstance/采集计划的 UI 和持久模型。
12. 脚本优先 Workflow Runtime 的 Context、Action 调用、fan-out/fan-in、等待、Child Workflow、Journal、Graph/IR 转换和取消/接管语义。
13. Entry → Story Knowledge Workflow 的绑定、批处理、脚本/Agent 升级策略、Proposal 自动接受门槛和 StoryMembership 迁移。
14. Admission、Ranking、Impression、Feedback 和 LLM 异步特征的第一版预算。
15. `nb-memory` Adapter/Port、共享记忆目录、Node 生产兼容性以及 Cosmos Observation/Behavior 到 memory 的映射。
16. 知识管理者 Web Chat、`cosmos cli`、ingest 参与方式和高权限操作的最小运行合同；当前不建设审批 UI。
17. Agent 记忆与行为观察生成程序可读个性化配置的 schema、更新频率和人工覆盖边界。
18. Research Request、Trigger、Research Workflow、外部渠道访问、结果重新入库和失败恢复语义。

这些事项不阻塞 Phase 0，且本次 grilling 不继续展开。
