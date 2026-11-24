---
parent: docs/workbench/README.md
range: 核心术语、对象关系速记与自动化词汇
sealed_at: —
tags: [workbench, context, terminology]
tokens: 4200
---

# 工作台分册 01：核心语言、关系速记与自动化语言

## 核心语言

### 信息库

Cosmos 在用户授权和资源预算内持续积累、可查询并尽量可离线访问的内容集合。它保存来源证据、信息条目、关系、用户数据和 Agent 产物。

“已录入后可离线访问”不等于完整复制所有外部资源；正文、图片和附件按来源能力、权限与存储策略尽可能保存。

### 信息条目（Entry）

用户可以单独阅读、收藏、标注和引用的一条来源内容，例如文章、帖子、视频、邮件、群聊消息或公告。它必须保留来源身份，但不要求存在 URL。

“原始报道”不适合作为上位词，因为邮件、娱乐视频和群聊消息未必是报道；“信息”又过于宽泛。当前统一称为“信息条目”，代码概念为 `Entry`。

采集实现中还会保留不可变的 `Observation`，表示 Cosmos 某次实际看到的外部证据；这是为了处理重复轮询和来源编辑，不需要在普通产品对话中与 `Entry` 混用。

Phase 1B 的 `NormalizedIngestItem` 是 Connector 的唯一标准化输出。它使用独立的 `ContentKind` 表达 `post`、`article`、`video`、`audio`、`image`、`comment` 和 `listing`，不复用 Story 的 `kind`。

发布者 `Publisher` 是 Entry 的内容属性。`platformId` 明确允许为空：有作者名但没有平台 ID 时仍保存作者，空白 ID 规范化为 `null`；没有作者信息时 `publisher` 为 `null`。作者 ID 不参与 Entry 身份去重，未知作者类型使用 `unknown`。

来源时间使用 `TemporalValue`：Connector 优先提供证据层精准时间并统一为 UTC，拿不到时才保留展示文本解析出的 fallback。旧 `sourcePublishedAt` 只是查询/API 投影，时间精度提升不产生新 Revision；指标是 Entry 当前快照，变化不产生 Revision。

### Story（规范内容单元）

`Story` 是上层组织和展示使用的规范内容单元。每个 Entry 都属于一个主 Story，Story 使用稳定的 `kind` 区分 `event`、`document`、`media`、`thread` 等形态，并可用受管理、可扩展的 `subtype` 细分，例如 `media.comic`、`media.anime`。核心 kind 的合同保持稳定；新增 subtype 通过注册表声明所属 kind、展示信息、版本和身份规则，不把每个细分都升级成新的顶层 kind。

`event` Story 把描述同一现实事件的多个 Entry 归到一起，例如 BiliBili、AIHot 和 X 的三条“Qwen 3.8 Max 发布”。技术博客、教程、娱乐视频和讨论串也拥有 Story，但通常是单 Entry Story。

不同 kind 使用不同的归并标准。`event` 要求同一现实事件；共享人物或主题只说明“相关”。允许一个 Story 只有一个 Entry。

一个 Entry 只能属于一个主 Story，主 Story 表达该 Entry 自身的规范内容身份。Entry 可以通过 `evidence_for`、`mentions` 或具体文本片段关联多个其它 Story；一篇讨论多个事件的文章仍以 document Story 为主。

### 话题（Topic）

`Topic` 是用户或 Agent 为了持续理解某个问题而建立的关注范围。它回答的是：“为了理解这个问题，哪些 Story 值得持续放在一起？”

Topic 是主观且有目的的，可以带标题、问题、范围和纳入规则，例如“为什么 Jeff Dean 从 Google 离职引起轰动？”或“DeepSeek 定价与生态影响”。

Topic 与 Story 的区别不在持续时间，而在成员关系：Story 按“同一事件”归并，Topic 按“对同一问题有帮助”组织。Topic 只收录 Story，不直接收录 Entry。

Agent 只有在至少两个不同 Story 构成持续问题，或命中用户明确配置的跟踪规则时，才默认自动创建 Topic。单个紧急 Story 通常进入 Spotlight，而不是自动创建 Topic。

Topic 不自动过期。人工归档能力后置。Topic、维护、看板放置、Spotlight 和订阅分别由独立 Binding/Placement/Subscription 表达。

v1 不建立 Topic 的父子层级。需要表达 Topic 之间的联系时，使用带类型的 Topic Relation、标签或 Workspace/Board 的组织结构。

一个 `(Topic, Story)` 组合只有一个当前成员角色；角色变更、纳入和移除通过 revision history 保存，不在 v1 同时维护多方并列 assertion。

### 相关内容

“相关”不是 Story 成员关系。Topic、Workspace、Spotlight 和 Feed 等上层体验以 Story 为组织单位；Entry 仍作为 Story 内的来源证据。第一版使用实体、时间、引用、因果、BM25 和用户兴趣等信号，暂不使用 embedding。

例如“Jeff Dean 创立 Discovery Loop”和“Jeff Dean 离开 Google/Gemini”共享人物并可能构成前后发展，因此适合作为相关 Story，或共同进入一个 Topic；它们不是同一个 Story。

### 分类

分类说明“这类内容放在哪里浏览”，例如开发、硬件、娱乐。它通常由标签和持久查询组合实现，不承担事件聚类或话题跟踪职责。

### 持续工作区（Workspace）

`Workspace` 是一个长期存在、可更新、可交互的用户体验单元，已经替代此前的 `Feature`。`Feature` 在软件开发中通常表示“功能”，同时又被拿来表示话题、页面和精华，歧义过大。

Workspace 可以引用多个 Story、Topic、查询或集合，绑定视图模板和可选的 Workflow/Agent，并保存产物引用与用户交互状态；可以有一个可选的主要锚点，但不要求只能围绕一个 Topic。它不直接拥有或复制信息条目；更换 Agent、模板或报告版本后，身份、看板位置和进度仍然存在。

“每天五个单词”“Jeff Dean 离职专题”“每日 AI 写作竞品分析”都可以是 Workspace。

内部统一使用 `Workspace`；界面按 kind 显示“栏目”“专题”“学习计划”或“工作区”，不强制一个中文总称。

Workspace 的“正在更新”不是 Workspace 身份、生命周期或看板可见性的字段。它由独立的 Workspace Update/Run 状态投影表达，状态为 `queued`、`running`、`waiting`、`succeeded`、`failed` 或 `cancelled`。更新期间仍能查看最近一次成功发布的内容，失败或取消不会替换它。

### 产物（Artifact）

`Artifact` 是用户、系统或 Agent 生成的一次可保存结果，例如研究报告、批注版文章、图片、数据集、附件包或可视化网页。

Artifact 是版本化输出，不负责长期身份、自动刷新或用户进度。Workspace 可以连续产生多个 Artifact Revision。

### 热点（Spotlight）

热点不是新的内容类型，而是某个 Story、Topic 或 Workspace 在一段时间内获得高关注展示的结果。

系统可以根据消息量增速、来源多样性、重要性、紧急性和用户关注计算信号；自动 Spotlight 使用可续期 TTL，人工固定可以不设 TTL。

### 时间线（Timeline）

Timeline 是按时间展示 Story 或 Topic 更新的视图，不是与 Story、Topic 并列的聚合实体。台风登陆适合 Timeline 视图，不意味着它必须成为一种 `Timeline` 类型。

### 精华

“精华”是看板中的策展角色，不是单一底层实体。需要周期更新、Agent 维护或交互状态时使用 Workspace；只是一份固定报告或网页时使用 Artifact。

### 信息流与看板

信息流（Feed）是按分类、查询或推荐策略排列出的连续浏览结果，不是另一份内容副本。

看板（Board）把 Spotlight、精华、Workspace、Artifact 和 Feed 组合、分区和排序，但不拥有底层内容。

## 关系速记

```text
Observation -> Entry -> Story -> Story Revision
                     \-> source evidence

Story + Entity -> Topic
Topic / Story / Query --input binding--> Workspace -> Artifact Revision

Story / Topic / Workspace --Spotlight--> Board
Story --Ranking--> Feed --> Board
```

- `Entry -> Story` 是按 Story kind 判定的主归属；event kind 才要求“同一事件”的严格归并。
- `Story -> Topic` 是“对这个问题有帮助”的主观纳入；Topic 不直接收录 Entry。
- `related_to` 是比 Topic 更轻量、可由算法动态计算的关系。
- Story/Topic merge 选择 canonical ID；旧 ID 永久作为 alias/redirect，历史 revision 和引用不删除。
- Story split 保留旧 Story 作为历史壳，并以 `replaced_by[]` 明确列出后继 Story；旧 ID 不会被静默解析到某一个后继。
- Topic 不建立父子层级；Topic 间关系、标签以及 Workspace/Board 组织承担跨 Topic 的导航。
- `(Topic, Story)` 只有一个当前成员角色，角色变化通过 revision history 记录。
- Topic、Workspace、Spotlight 和 Feed 等上层体验使用 Story，不直接使用 Entry；需要查看证据时再展开 Story 成员。
- Workspace 负责持续体验，Artifact 负责某一次输出，Board 负责摆放。
- Workspace 输入关系可以是多对多，并可标记一个主要锚点；Workspace 不因绑定或解绑 Topic 而改变身份。
- Workspace Update/Run 是维护执行状态；它与 Workspace 生命周期、Board Placement 和 Interaction State 分开。
- Workspace Update 的候选内容只有成功时才原子发布；失败或取消保留上一成功版本。
- 人类接受的字段可以保护，Agent 先生成候选 Revision，不能静默覆盖受保护字段。
- Read State 保存 `last_seen_revision_id`，新 Revision 派生“有更新”，不删除历史已读事实。
- merge 当前用户状态解析到 canonical；split 不自动把状态或 Topic membership 复制到全部后继。
- Spotlight 人工固定/排除绑定具体 Placement，直到用户解除；不同 kind 共用 policy 合同。

## 自动化语言

- `Source`：从哪里获取什么信息。
- `Connection`：用户在某个外部平台上可复用的一次登录或授权关系。
- `CollectionPlan`：用户可见的采集计划；它把 Connection/Source Operation、Trigger、Workflow、checkpoint、预算和重叠策略组合成一个独立采集目标。
- `Trigger`：何时或因何开始。
- `Workflow`：要完成的过程，负责流程、分支、等待、子任务和收口。
- `Activity`：Workflow 中一次需要 journal 的外部读取、写入、等待或非确定性操作。
- `ActionDefinition`：Activity 可以调用的一项版本化能力合同。
- `WorkflowRun`：某一版 WorkflowDefinition 对一份输入快照的一次执行。
- `Job`：宿主为了执行 Activity 而创建的可领取任务。
- `Attempt`：Worker 对 Job 的一次实际执行；它持有本次执行的 lease。
- `Step`：可选的命名逻辑分组和 UI 投影，不是每次执行都必须创建的底层原语。
- `TaskStore`：Job、状态、重试和 lease 的持久权威来源。
- `WakeupBus`：通知 Worker 有工作可领取的机制；它不拥有 Job 的状态或终态。
- `Product Service API`：Web、CLI、Desktop 和知识管理者工具访问 Cosmos 产品
  Command、Query、Event 与受控文件的公共边界。
- `Worker Admin API`：单个 Worker 面向运维的健康、能力、指标和 drain 边界；它不
  接受同步 Job 执行请求。
- `Worker Gateway`：无数据库权限的远程 Worker 主动领取 Attempt、续租和回传结果
  的协议边界；TaskStore 仍是任务和 lease 的唯一权威。
- `Execution Placement`：ActionDefinition 对执行位置的稳定声明，区分
  `host`、`trusted_worker` 和 `remote_worker`。
- `Agent`：通过可选 Agent Action 参与 Workflow 的协作者；它可以维护 Topic 或 Workspace，但不能改写来源原文。
- 人类、Agent 和系统的每次修改都记录 actor、时间、操作、基础 revision、理由和关联 Run。第一版是个人本地优先，不建设细粒度权限系统。
- 当前单用户阶段按最大产品权限运行，不建设审批 UI 或细粒度权限模型；Service/Capability 边界首先是执行、恢复和未来隔离合同，不是当前阶段的权限拦截。
- 未来需要多人、远端或不可信扩展时，再将外部 Source、数据范围、Secret 和外部发送纳入独立权限/审批策略。
- 第一版只运行用户明确安装的本地可信扩展，复杂权限 UI 和不可信插件沙箱后置。
