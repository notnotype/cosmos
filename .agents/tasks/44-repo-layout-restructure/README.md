# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 3a · 插件与 HTTP 合同已完成并验证通过，待维护者审阅决定提交/合并与启动 3b-1**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（append-only）

## 当前切片（阶段 3a · 插件与 HTTP 合同）

- **生命周期阶段**：阶段 3a（分支 `feat/task44-stage3a-plugin-api-views`，工作区 `.worktree/task44-stage3a-plugin-api-views`，基准 `d7a77af`）
- **连贯目标**：建立两个新共享包并切换引用——`@cosmos/api-views`（HTTP 视图/命令 Zod schema + `HttpCosmosClient`/`CosmosTransportError`，取代 `contracts` 与 `transport-http`）与 `@cosmos/plugin-sdk`（插件 SPI 与共用值类型）；旧包退化为薄转发壳，留待 3c 删除。
- **可观察验收**：
  1. `plugins/**` 源码与配置对 `@cosmos/{application,contracts,domain}` 零引用；`apps/web/{src,test,package.json}` 对 `@cosmos/{contracts,transport-http}` 零引用。
  2. 两新包各有冻结入口合同：`api-views` 626 导出、`plugin-sdk` 79 导出，均由 `entry-surface.txt` + 运行时一致性测试看守。
  3. `bun install --frozen-lockfile`、`typecheck`、`test`（1603 passed，3 条 `prisma-cli` 临时目录环境限制除外）、`build:packages`、`build:web`、`lint:web`、`test:browser:component-lab`（64/64）、`docs:check`、`size-governance` 全绿。
- **受影响合同**：包边界与入口面（`packages/{api-views,plugin-sdk,contracts,transport-http}`）、测试收集（`packages/**/test/**`）、构建与 typecheck 脚本顺序。
- **核心文件**：`packages/plugin-sdk/**`、`packages/api-views/**`、`packages/{domain,application}/src/{content,temporal,logger,connector-*}.ts`、`plugins/{rss,collectors}/**`、`apps/web/src/**`、`config/vitest.*.config.ts`、`package.json`、`bun.lock`。
- **验证层级**：旧引用归零扫描 + 两新包入口合同 + 全仓 typecheck/test/build + Web lint/组件实验室 + 文档与体积门禁。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（已合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | **已完成（已合并）** | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | **已完成（待审阅提交/合并）** | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | 未开始 | 阶段 3a 合并 + **维护者书面确认写入所有权、事务边界与 `catalog` 归属** | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | 未开始 | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage3a-plugin-api-views`（分支 `feat/task44-stage3a-plugin-api-views`）的阶段 3a 改动，确认是否提交、`--no-ff` 合并至 `master` 并清理该 worktree。
2. 合并后启动 3b-1 前，仍需维护者书面确认阶段 0 的模块矩阵、54 表写入所有权、事务边界与 `catalog` 归属（主册 D30 门禁）。
