# ProbeWorker 规范（原 IngestionWorker 位置）

> 注：旧 `IngestionWorker`、`IngestionService`、`source-ingest` 作业与内置采集调度已于 2026-12-03（P2 后端双轨清理）彻底退役；全部采集执行统一经 `cosmos.ingest@1` Durable Workflow 承载。本文件保留原路径以避免历史索引断链，正文描述当前独立轻量 `ProbeWorker`（`"probe"` 泳道）的实现规格。

## 状态

当前实现规格；后续代码变化应同步更新本文。

## 最后更新

2026-12-03

## 组件定位

本文描述 `apps/backend/src/worker/probe-worker.ts` 中的 `ProbeWorker`。

该组件在 Worker 进程的 `"probe"` 泳道中轮询持久 `Job` 表，按租约认领并执行三类只读/授权连通性探测：`source-probe`、`source-config-probe` 以及（接线时）`connection-probe`。它不包含任何采集（`source-ingest`）或定时调度逻辑，也不触碰 Workflow Envelope、Kernel Activity 或 Completion。

共享的 [Job](../contracts/0001-public-contracts.md) 与 [Source](../contracts/0001-public-contracts.md) 采用公共合同中的 canonical 定义；探测服务语义见 [Connector Runtime](0001-connector-runtime.md)。

### 在系统中的位置与作用
它是 Worker 进程中专门消费非工作流探测 `Job` 的轻量轮询器，位于 `WorkerRuntime` 的 `"probe"` 泳道与 `CosmosRepository`、三类探测服务之间。

### 解决的问题
在退役旧 `IngestionWorker`/`IngestionService` 与 `Run`/`Step` 表后，保持既有探测 HTTP 接口、DTO 与前端轮询零破坏，并把连通性探测与耐久采集工作流清晰隔离。

### 使用方式
`WorkerRuntime` 在每轮 poll 末尾调用 `probeWorker.pollOnce()`；`ProbeWorker` 认领合法探测 `Job`，开启租约续期定时器并分派至对应探测服务，最后调用 `repository.completeJob` 提交结果。

### 典型情景
用户在界面点击“测试来源”“探测未保存配置”或“检查连接登录态”时，Product API 创建对应探测 `Job`，Worker 进程由 `ProbeWorker` 异步消费并写回探测结果。

## 概念与定义

- **轮询周期**：一次 `pollOnce()` 调用。
- **受支持 Job**：claim 时 `acceptedKinds` 固定为 `["source-probe", "source-config-probe"]`，当且仅当传入 `options.connectionProbe` 时追加 `"connection-probe"`。
- **执行租约**：`claimNextJob` 返回的 `ClaimedProbeJob`（含 `id`、`kind`、`leaseToken`、`attempts`、`maxAttempts`、`payload`）；续租与完成均受 Repository lease token fencing 约束。
- **terminal 失败**：`attempts >= maxAttempts || !failure.retryable`。
- **完成被接受**：`repository.completeJob` 返回 `true`。返回 `false` 或抛错均不构成成功完成。

## 外部行为

`pollOnce()` 按以下顺序执行：

1. 调用 `repository.claimNextJob({ owner, leaseMs, acceptedKinds })`；无可用 Job 时返回 `null`。
2. 构造带 `jobId` 与可选 `sourceId` 的子 logger，记录 `job.claimed`。
3. 启动租约续期定时器，间隔为 `max(1000, floor(leaseMs / 3))` 毫秒；续租返回 `false` 记 warning `job.lease_lost`，异常记 error `job.lease_renew_failed`，均不中断已在执行的探测。
4. 按 `job.kind` 分派：
   - `source-probe` 且配置 `options.probe`：读取 `sourceId` 调用 `probe.runSource(sourceId)`；
   - `source-config-probe` 且配置 `options.configProbe`：解析 `configProbe` 命令调用 `configProbe.run(command)`；
   - `connection-probe` 且配置 `options.connectionProbe`：读取 `connectionId` 调用 `connectionProbe.run(connectionId)`；
   - 其余情况（未支持类型或对应探测服务未接线）：以 `status: "failed_terminal"`、`error: \`Unsupported job: ${job.kind}\`` 完成 Job 并记录 `job.failed_terminal`（`errorCode: "unsupported_job"`）。
5. 探测成功时调用 `completeClaimedJob` 提交 `status: "succeeded"` 与 `result`，被接受则记录 `job.completed` 并返回 `ProbeJobResult`；失败时进入 `finishFailedJob` 归类重试或终态化。
6. `finally` 中清除租约续期定时器。

## 输入

构造选项为：

```ts
export interface ProbeWorkerOptions {
  owner: string;
  leaseMs: number;
  probe?: ConnectorProbeService;
  configProbe?: SourceConfigProbeService;
  connectionProbe?: ConnectionProbeService;
  logger?: LoggerPort;
}
```

- `repository` 仅需 `Pick<CosmosRepository, "claimNextJob" | "renewJobLease" | "completeJob">`。
- 不接收 `ingestion`、`schedule`、`pollIntervalMs` 或 `now` 选项。

## 输出

`pollOnce()` 返回 `Promise<ProbeJobResult | null>`：

```ts
export interface ProbeJobResult {
  jobId: string;
  status: "succeeded" | "retry_wait" | "failed_terminal";
  attempts: number;
}
```

- 没有可认领 Job 时返回 `null`。
- `repository.completeJob` 返回 `false` 或抛错时记录 `job.completion_rejected` / `job.completion_failed` 并返回 `null`，不返回伪造结果。

## 状态与持久化

`ProbeWorker` 自身无持久状态。探测 `Job` 的状态由 `PrismaCosmosRepository` 在 SQLite `Job` 表维护（`workflowRunId: null`）；`toJobSnapshot` 将不再有旧 `Run` 表外键的探测作业投影为 `runId: null`。

## 状态转换

```text
queued -> leased -> succeeded
                  -> retry_wait
                  -> failed_terminal
```

- `queued -> leased` 由 `claimNextJob` 原子完成。
- 探测成功进入 `succeeded`；可重试且 `attempts < maxAttempts` 失败进入 `retry_wait`；不可重试、达到上限或未接线/不支持进入 `failed_terminal`。
- 过期 lease 的完成请求由 Repository 拒绝（`completeJob` 返回 `false`）。

## 副作用

- 认领与续租 `Job` lease；
- 调用 `probe.runSource` / `configProbe.run` / `connectionProbe.run`（可能访问外部平台，仅 `connectionProbe` 写回连接状态）；
- 调用 `repository.completeJob`；
- 写入带 `jobId` 与可选 `sourceId` 上下文的结构化日志。

该组件不创建 `WorkflowRun`、不写 Observation/Entry/Checkpoint，也不执行任何调度扫描。

## 错误与降级

异常由 `failure-helpers.ts` 的 `normalizeFailure` 归类：

- `ConnectorExecutionError` 保留 `code` 与 `retryable`；
- 其它带 `message`/`code`/`retryable` 属性对象仅在 `retryable === false` 时视为不可重试；其余默认 `retryable = true`。
- 退避延时固定为 `retryDelayMs(attempt) = min(30000, 1000 * 2 ** max(0, attempt - 1))`；terminal 失败不传 `retryDelayMs`。
- 续租失败仅记 `job.lease_lost`，不主动取消正在进行的探测。

## 依赖

- `CosmosRepository` 的 `claimNextJob`、`renewJobLease`、`completeJob`；
- 可选 `ConnectorProbeService`、`SourceConfigProbeService`、`ConnectionProbeService`；
- `failure-helpers.ts`（`normalizeFailure`、`retryDelayMs`、`readSourceId`、`readConfigProbeCommand`、`readConnectionProbeConnectionId`、`readOptionalSourceId`）；
- `LoggerPort`（经 `resolveLogger` 解析）。

## 配置

`owner`、`leaseMs` 与探测服务由调用方通过 `ProbeWorkerOptions` 传入，组件自身不读取环境变量；Worker 组合根默认传入 `config.leaseMs`（120,000 ms）。

## 重建验收

1. 未注入 `connectionProbe` 时，`claimNextJob.acceptedKinds` 严格为 `["source-probe", "source-config-probe"]`；注入 `connectionProbe` 时为 `["source-probe", "source-config-probe", "connection-probe"]`，绝不认领 `"source-ingest"` 或 `"workflow-activity"`。
2. Repository 无可认领 Job 时，`pollOnce()` 返回 `null`。
3. 认领成功后续租定时器间隔为 `max(1000, floor(leaseMs / 3))` ms；续租返回 `false` 时记录 `job.lease_lost` 且不取消探测。
4. 三类探测成功时均以 `status: "succeeded"` 与 `result` 调用 `completeJob`；缺失对应服务或遇到不支持的 `kind` 时以 `status: "failed_terminal"`、`error: "Unsupported job: <kind>"` 完成。
5. `completeJob` 返回 `false` 或抛错时，`pollOnce()` 返回 `null`。
6. `attempts >= maxAttempts` 或 `retryable === false` 时完成为 `failed_terminal`；否则以 `retryDelayMs(attempts)` 完成为 `retry_wait`。

## 实现与测试锚点

- 实现：[probe-worker.ts](../../../apps/backend/src/worker/probe-worker.ts)、[failure-helpers.ts](../../../apps/backend/src/worker/failure-helpers.ts)、[worker.ts](../../../apps/backend/src/composition/worker.ts)
- 测试：[connector-probe.test.ts](../../../apps/backend/test/modules/sources/connector-probe.test.ts)、[logger.test.ts](../../../apps/backend/test/composition/logger.test.ts)、[worker-pipeline.test.ts](../../../apps/backend/test/composition/worker-pipeline.test.ts)

## 非目标/边界

- 不执行 `source-ingest` 或任何采集入库逻辑；
- 不执行定时调度扫描（调度由 `createScheduleQueue` 与 `IngestWorkflowControlService` 负责）；
- 不操作 Workflow Kernel、Activity、Completion 或 `WorkflowRun`。
