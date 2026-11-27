# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 3b-1 · 后端合并与模块化已完成并验证通过，待维护者审阅提交/合并与决定是否启动 3b-2**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（历史阶段分册见 [`walkthrough/stages-0-to-1.md`](walkthrough/stages-0-to-1.md) 与 [`walkthrough/stages-2-to-3a.md`](walkthrough/stages-2-to-3a.md)）

## 当前切片（阶段 3b-1 · 后端合并与模块化）

- **生命周期阶段**：阶段 3b-1（分支 `feat/task44-stage3b1-backend-merge`，工作区 `.worktree/task44-stage3b1-backend-merge`，基准 `cef623a`）
- **连贯目标**：在维护者书面确认 12 模块矩阵、54 表写入所有权、事务边界与 `modules/catalog` 归属后，拆解 `sources.ts` 基线文件，将 API/Worker 与 6 个后端内部包合并入 `apps/backend`（`composition/core.ts` + `composition/worker.ts` 双组合根 + `UnitOfWork`），迁移 Prisma、全部后端测试/夹具/进程 E2E、Task 39 可执行资产、脚本与 Docker/Compose，并挂载 3 项 CI 边界检查。
- **可观察验收**：
  1. `apps/backend` 落地 12 个无环业务模块、`UnitOfWork` 与双入口（`entries/{api,worker}.ts`）；`packages/storage-prisma/src/repository/sources.ts` 已拆分并从 `code-baseline.json` 移除。
  2. 3 项 CI 边界检查（`check-entry-closure.ts`、`check-module-boundaries.ts`、`check-shared.ts`）均在当前仓库 PASS、均以最小反例返回非零证明拦截，并已挂入 `.github/workflows/ci.yml` `quality` job。
  3. 门禁实测：`bun install --frozen-lockfile`、`db:validate`、`db:generate`、隔离库 `db:migrate`、`typecheck`、`build`、`test`（236/236，含 `prisma-cli` 独立 7/7）、`test:property`（3/3）、`test:e2e`（7/7）、`test:acceptance`（7/7，含 Task 39 新路径）、`UnitOfWork` 中途失败回滚、137+4 路由守卫、双入口冷/热启动及信号退出、`docs:check`、`size-governance`、`git diff --check` 全绿。Docker daemon 未运行，`test:docker` 按 D32 登记为未验证待补跑。
- **受影响合同**：后端模块化边界与单表写入所有权、跨模块 `UnitOfWork` 事务、Prisma schema 与 CLI 路径、双进程冷/热启动、Docker/Compose 与验收路径、CI `quality` 边界门禁。
- **核心文件**：`apps/backend/**`、`scripts/{prisma,dev,dev-service,smoke-node.ps1}`、`scripts/ci/check-{entry-closure,module-boundaries,shared}.ts`、`scripts/e2e/*`、`scripts/acceptance/**`、`docker/*`、`config/vitest.*.config.ts`、`.github/workflows/ci.yml`、`docs/doc-governance/code-baseline.json`、`package.json`、`bun.lock`。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（已合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | **已完成（已合并）** | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | **已完成（已合并 `cef623a`）** | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | **已完成（待审阅提交/合并）** | 阶段 3a 合并 + 维护者书面确认写入所有权、事务边界与 `catalog` 归属 | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | 未开始 | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage3b1-backend-merge`（分支 `feat/task44-stage3b1-backend-merge`）的阶段 3b-1 改动，确认是否提交、`--no-ff` 合并至 `master`。
2. 合并后推进阶段 3b-2：将 `AppController` 137 条路由拆进对应模块 Controller、移除过渡门面与 `AppController` 例外、升级守卫为 `AppModule` 全量 160 条零差异比对，并同 PR 更新架构 §14 与 ADR-0003。
