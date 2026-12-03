# Connector Runtime 组件规格

## 状态

当前实现规格；后续代码变化应同步更新本文。

## 最后更新

2026-12-03（P2 双轨清理：移除已退役的 `IngestionService`，`connection-probe` 改为由 `ProbeWorker` 认领）

## 组件定位

本组件由以下应用层服务组成（位于 `packages/plugin-sdk` 与 `apps/backend/src/modules/sources/`）：

- `ConnectorRegistry`：维护当前进程可用的采集连接器，并按来源类型解析连接器。
- `ConnectorProbeService`：对已有来源执行只读探测，验证连接器配置并尝试获取一批数据。
- 配合 `SourceConfigProbeService` 与 `ConnectionProbeService`，共同构成 `ProbeWorker` 与目录解析所需的连接器运行层。

组件处于连接器实现、领域持久化接口和调用方之间。它负责调用编排和错误传播，但不拥有领域数据真相，也不提供跨进程工作流语义。

### 在系统中的位置与作用
它位于具体 Connector、领域/Repository 端口和应用调用方之间，提供连接器解析和只读探测编排；正式采集全部由 `cosmos.ingest@1` Durable Workflow 承载。

### 解决的问题
它把“按 Source kind/connectorId 找到连接器、校验配置、执行只读探测”串成一致入口，并集中传播连接器错误；它不替代 Workflow Host。

### 使用方式
组合根先注册 `ConnectorRegistry`；调用方通过 registry 解析连接器，已保存来源探测走 `ConnectorProbeService`，未保存配置探测走 `SourceConfigProbeService`，连接授权探测走 `ConnectionProbeService`。

### 典型情景
`ProbeWorker` 需要执行 `source-probe`、`source-config-probe` 或 `connection-probe` 时，或 Ingest Workflow（`source.fetch@1`）需要解析并调用连接器时，使用这里的服务，不让 Connector 直接访问 Prisma。
## 概念与定义

### IngestConnector

`IngestConnector` 是连接器运行时端口。实现必须公开以下元数据：

- `id: string`
- `description: string`
- `configVersion: string`
- `capabilities: readonly string[]`

其两个方法签名是两个不同的输入形状：

```ts
validate(source: SourceSnapshot): void;
fetchItems(input: {
  source: SourceSnapshot;
  cursor: string | null;
  idempotencyKey?: string;
  signal?: AbortSignal;
  /** 命名空间已固定的非秘密状态句柄（ADR-0017/0018）；宿主没接状态存储时为 undefined。 */
  state?: ConnectorStateHandle;
}): Promise<{
  items: readonly NormalizedIngestItem[];
  nextCursor: string | null;
}>;
```

`ConnectorStateHandle` 只暴露 `get(key)`/`put(key, value, expectedVersion)`——命名空间由宿主按 manifest 的 `stateStoreNamespace` 解析（`{id}` 替换为**采集计划 id**，ADR-0023 决策 2；声明为 null 就不给句柄），连接器不接触命名空间与并发控制。Ingest Workflow 的 `source.fetch@1` 通过 `IngestActionOptions.connectorState` 注入它；探测路径不注入，连接器仅作只读无状态抓取。该回调允许返回 Promise：宿主在解析句柄时会登记抽屉归属（`ConnectorStateStorePort.registerNamespace`，ADR-0026），登记失败或与别的计划冲突只记 `connector.state.registration_skipped`／`connector.state.owner_conflict` 日志，不影响这一轮抓取。

连接也随执行快照交给连接器：`SourceExecutionSnapshot.connection` 是宿主在**入队时冻结**的非秘密连接投影（`{id, connectorId, configJson}`，AUT-016 要求排队后改连接配置不改变已创建 Run 的输入），连接器从它读自己的适配器配置——Bilibili 的 OpenCLI profile 就在这里，不再在 `config` 里。该字段可选：未保存配置的探测（`SourceConfigProbeService`）通过一个**只读** `resolveConnection` 回调拿到同一份投影；该服务仍然拿不到 `CosmosRepository`，所以结构上无法持久化 observation/entry/asset/checkpoint。

端口还有一个**可选**的连接级方法（ADR-0027 决定 2）：

```ts
probeAuthorization?(input: {
  connection: SourceConnectionProjection;
  signal?: AbortSignal;
}): Promise<{ outcome: "active" | "expired" | "error"; account?: string | null; reason?: string | null }>;
```

它按**连接**而不是按来源调用——检查「这条登录态还能不能用」不需要来源——所以宿主按 `connection.connectorId` 解析连接器（`ConnectorRegistry.resolveByConnectorId`，不走 `resolve(source)`）。适配器不用实现它；能不能发起探测由 manifest 的 `auth.probeSupported` 声明。适配器把预期失败说成 `outcome`（`expired` = 需要重新登录，`error` = 没得出结论），只有真正的意外才抛异常。

`ConnectionProbeService` 承载这条路径：读连接 → 解析连接器 → 调 `probeAuthorization` → 写回状态、账号、失效原因与 `lastCheckedAt`。它**不产生 Run、不产生条目**——探测是连接的事实，不是采集，所以它不能走 ingest 管线（那条路径抓到什么都会入库）。写回映射固定：`active` 清空失效原因，`expired`/`error` 落原因；适配器没给出账号标签时保留连接上的原值。它由 Worker 的 `connection-probe` Job 驱动（`ProbeWorker` 的认领清单显式列出该 kind，且只在接线了该服务时才认领）。

`validate` 接收 Source 对象本身，绝不是 `{ source }` 包装对象；只有 `fetchItems` 使用对象参数。`validate` 不返回连接器结果，验证失败通过抛出异常表示。

采集项采用 [NormalizedIngestItem](../domain/0001-normalized-content.md)；来源及其他共享契约采用 [公共契约](../contracts/0001-public-contracts.md)。

### ConnectorResolver

`ConnectorResolver` 是从来源到连接器的解析边界。`ConnectorRegistry` 实现该边界，并依据 `source.kind` 查找注册表中同名 `connector.id` 的连接器。注册时不会替连接器和 Source 做额外的 kind 一致性校验；因此注册的 `id` 必须在实际使用的 Source kind 中可解析。


### ConnectorExecutionError

`ConnectorExecutionError` 表示连接器执行阶段的已分类错误。允许的 `code` 仅为：

- `dependency_unavailable`
- `authentication_required`
- `timeout`
- `rate_limited`
- `malformed_payload`
- `unsupported_version`
- `invalid_configuration`

错误包含 `retryable`。调用方未显式指定时，其默认值为 `true`。

该错误只携带分类和可重试性信息；本组件不会因为 `retryable` 为 `true` 而自动重试。

## 外部行为

### ConnectorRegistry

- `register(connector)` 按 `connector.id` 将连接器加入进程内注册表。
- 同一 `connector.id` 不能重复注册；重复注册立即抛出 `Error`。
- `resolve(source)` 按 `source.kind` 查找连接器。
- 找不到连接器时，`resolve` 抛出包含 `Unsupported source connector` 的错误。
- `validate(source)` 先解析连接器，再调用该连接器的 `validate(source)`。
- `descriptors()` 返回已注册连接器的 `id`、`description`、`capabilities` 和 `configVersion`。
- `descriptors()` 按注册顺序返回结果，不自行排序。
- 每个 descriptor 中的 `capabilities` 是副本，调用方修改该值不得修改连接器自身持有的 `capabilities`。

### ConnectorProbeService

`runSource(sourceId)` 执行以下行为：

1. 通过 `getSource` 读取来源。
2. 来源不存在时抛出错误。
3. 通过 `ConnectorResolver` 解析连接器。
4. 调用连接器的 `validate(source)`。
5. 调用 `fetchItems({ source, cursor: null })`。
6. 返回 [SourceProbeResult](../contracts/0001-public-contracts.md)。

探测结果反映来源标识、连接器标识、返回项数量、是否存在下一游标以及检查时间。

探测过程中不传递 `idempotencyKey`，也不传递 `AbortSignal`。

## 输入

### ConnectorRegistry

- 注册输入：符合 `IngestConnector` 行为约束的连接器实例。
- 解析及验证输入：来源对象，其共享契约见 [公共契约](../contracts/0001-public-contracts.md)。

### ConnectorProbeService

- `sourceId`：要探测的已有来源标识。
- 构造依赖：提供 `getSource` 的读取能力以及一个 `ConnectorResolver`。

## 输出

### ConnectorRegistry

- `resolve` 返回与 `source.kind` 对应的连接器；未命中时抛出上述错误。
- `validate(source)` 先解析、调用 `connector.validate(source)`，成功后返回该连接器；验证异常原样传播。
- `descriptors` 返回注册连接器的描述信息快照，并复制 `capabilities`。

### ConnectorProbeService

成功时返回 [SourceProbeResult](../contracts/0001-public-contracts.md)。其中：

- `sourceId` 对应被探测来源。
- `connectorId` 对应实际解析到的连接器。
- `itemCount` 对应本次 `fetchItems` 返回项数量。
- `nextCursorAvailable` 表示连接器是否返回了可继续采集的游标。
- `checkedAt` 表示本次探测的检查时间。

## 状态与持久化

`ConnectorRegistry` 的注册状态仅保存在当前进程内的 `Map` 中。进程退出后，该注册状态不会由本组件恢复。

`ConnectorProbeService` 不写入领域数据，并且不得调用：

- `persistWorkflowIngestItem`
- `setCheckpoint`

`ConnectionProbeService` 仅通过其仓储端口写回连接授权状态、账号标签、失效原因与 `lastCheckedAt`，不产生 Run、Observation、Entry 或 Checkpoint。
## 状态转换

### 注册表

- 未注册 → 已注册：首次以某个 `connector.id` 调用 `register`。
- 已注册 → 拒绝重复注册：再次使用相同 `connector.id` 注册时抛错，原映射保持不变。
- 已注册项没有由本组件公开定义的移除或替换转换。

### 探测

探测是一次无持久化状态转换的调用序列：

`读取 Source → 解析 Connector → 验证 Source → 获取数据 → 返回探测结果`

任一步骤失败时调用终止，错误原样向上抛出，不产生领域持久化状态转换。


## 副作用

### ConnectorRegistry

- 修改当前进程内的连接器 `Map`。
- 不写入 Repository。
- 不执行连接器网络请求。

### ConnectorProbeService

- 调用来源读取接口。
- 调用连接器验证逻辑。
- 调用连接器获取逻辑；该逻辑可能访问外部依赖。
- 记录 `probe`、`validate` 和 `fetch` 阶段的结构化日志。
- 不创建 Run，不写 Checkpoint，不持久化采集项。

## 错误与降级

- 重复注册：立即抛出 `Error`，消息为 `Duplicate connector id: ${connector.id}`。
- 无匹配连接器：抛出消息为 `Unsupported source connector: ${source.kind}` 的错误。
- `ConnectorProbeService` 的 Source 缺失消息为 `Source not found: ${sourceId}`；解析、验证或获取失败时记录阶段日志并将原异常对象向上抛出，不创建 Run、Checkpoint 或采集项。
- `retryable` 只是结果分类；本组件不自动重试（重试退避由 `ProbeWorker` 或 Workflow Host 负责）。

## 依赖

### ConnectorRegistry

- JavaScript/TypeScript 进程内 `Map`。
- 已注册的 `IngestConnector` 实例。

### ConnectorProbeService

- `getSource`：按来源标识读取 Source。
- `ConnectorResolver`：按来源解析连接器。
- 连接器的 `validate` 和 `fetchItems`。
- 结构化日志设施。
- 时间来源，用于产生探测检查时间。

## 配置

- 连接器通过 `id` 与 `source.kind` 建立解析关系。
- `configVersion` 是连接器 descriptor 的一部分，并随 `descriptors()` 输出。
- `capabilities` 是连接器 descriptor 的一部分，对外返回时必须复制。
- 来源配置由连接器的 `validate(source)` 解释和验证。
- 本组件不定义额外的持久化注册表配置。
- 本组件不定义自动重试次数、退避策略或超时策略。
- 当前探测路径不向连接器传递 `AbortSignal`。
- 当前探测路径不向连接器传递 `idempotencyKey`。

## 重建验收

1. 注册两个不同 `id` 的连接器后，`descriptors()` 必须按注册顺序返回两个 descriptor，且不得自行按 `id` 或其他字段排序。
2. 修改 `descriptors()` 返回值中的 `capabilities` 后，再次读取 descriptor 或检查原连接器时，原 `capabilities` 必须保持不变。
3. 使用已注册的 `connector.id` 再次注册时，`register` 必须立即抛出 `Error`，且原连接器仍可被解析。
4. `resolve(source)` 必须仅依据 `source.kind` 解析连接器；没有匹配项时必须抛出包含 `Unsupported source connector` 的错误。
5. `ConnectorRegistry.validate(source)` 必须先解析连接器，并且恰好调用所解析连接器的 `validate(source)`。
6. `ConnectorProbeService.runSource` 在 Source 不存在时必须失败，且不得调用连接器或任何写入方法。
7. 探测成功时，必须以 `cursor: null` 调用一次 `fetchItems`，且参数中不得提供 `idempotencyKey` 或 `signal`。
8. 探测成功时，返回的来源标识、连接器标识、项数量和下一游标可用性必须与实际读取和获取结果一致。
9. 探测无论成功或失败，都不得写入 Observation、Entry、Checkpoint 或创建 WorkflowRun。
10. 探测的解析、验证或获取失败时，原错误对象必须向上抛出，不得替换为成功结果或另一分类错误。
11. 探测执行必须产生覆盖 `probe`、`validate` 和 `fetch` 阶段的结构化日志。
12. `ConnectorRegistry` 重建后不得依赖先前进程中的注册状态；所有连接器必须重新注册。
13. 除 `ConnectionProbeService` 的连接状态写回外，上述组件不得声明或依赖自身的 durable 状态。
## 实现与测试锚点

- 实现：[connector-registry.ts](../../../packages/plugin-sdk/src/connector.ts)、[connector-probe.ts](../../../apps/backend/src/modules/sources/application/connector-probe.ts)、[connector-ports.ts](../../../packages/plugin-sdk/src/connector.ts)
- `ConnectorRegistry` 测试：[plugin-sdk 注册表测试](../../../packages/plugin-sdk/test/connector.test.ts)(describe `ConnectorRegistry`)
- `ConnectorProbeService` 测试：[connector-probe.test.ts](../../../apps/backend/test/modules/sources/connector-probe.test.ts)(describe `ConnectorProbeService`、`SourceConfigProbeService`)
- 运行时日志与耐久采集测试：[logger.test.ts](../../../apps/backend/test/composition/logger.test.ts)(describe `runtime logging context`)、[workflow-ingest.test.ts](../../../apps/backend/test/worker/workflow-ingest.test.ts)
- 公共契约：[公共契约](../contracts/0001-public-contracts.md)
- 规范化内容模型：[规范化内容模型](../domain/0001-normalized-content.md)

## 非目标/边界

- 不定义连接器内部如何访问远端系统、解析载荷或实现认证。
- 不定义共享契约或规范化内容的 canonical 数据结构；这些定义分别由 [公共契约](../contracts/0001-public-contracts.md) 和 [规范化内容模型](../domain/0001-normalized-content.md) 负责。
- 不提供连接器自动发现、持久化注册、热替换或跨进程注册同步。
- 不提供自动重试、退避、调度或并发控制策略。
- 不保证一批采集项及 Checkpoint 更新构成单一事务。
- 不拥有 Source、WorkflowRun、Checkpoint 或 Observation 的持久化真相。
- 不提供跨进程恢复语义。
- 不提供 signals、timers、children 或 outbox 语义。
- 不将该组件定义为 Workflow Kernel。
