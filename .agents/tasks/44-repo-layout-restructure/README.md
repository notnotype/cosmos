# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 3b-2 · 控制器拆分与 Zod Pipe 已完成并验证通过，待维护者审阅提交/合并与决定是否启动 3c**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（历史阶段分册见 [`walkthrough/stages-0-to-1.md`](walkthrough/stages-0-to-1.md) 与 [`walkthrough/stages-2-to-3a.md`](walkthrough/stages-2-to-3a.md)）

## 当前切片（阶段 3b-2 · 控制器拆分与 Zod Pipe）

- **生命周期阶段**：阶段 3b-2（分支 `feat/task44-stage3b2-controller-split`，工作区 `.worktree/task44-stage3b2-controller-split`，基准 `fbc75f3`）
- **连贯目标**：将过渡 `AppController` 的 137 条路由全部拆进所属业务模块 Controller 与动态 Nest 模块，落地参数级 `SchemaPipe`（以 `@cosmos/api-views` 为唯一校验来源，保留显式 body parser 安全路径），移除 `AppController`、`COSMOS_PRODUCT_PORT` 及 CI 临时例外，将路由守卫升级为 `AppModule` 全量 160 条零差异比对，并同 PR 更新架构 §14 与 ADR-0003。
- **可观察验收**：
  1. 18 个业务模块控制器通过 11 个功能 Nest 模块挂载至 `AppModule`，物理删除 `app.controller.ts`/`app.controller/*` 与 `app-controller-deps.ts`；`check-module-boundaries.ts` 已移除临时例外并经反例实测阻断 `app.controller.ts`（exit 1）。
  2. 迁移前后同口径反射比对：`AppModule` 全量 160 条路由（含 1 条 SSE `GET /api/v1/events`、1 条前缀排除 `POST /hooks/collection-plans/:token`、10 条显式 body parser 路由）与阶段 0 `routes-snapshot.json` 零差异。
  3. 门禁实测：`typecheck`、`build`（含 `build:web`）、3 项 `scripts/ci/check-*.ts`、`api-route-table.test.ts`、`http-validation-and-guards.test.ts`、`test`（235/235，含 `prisma-cli` 独立 7/7）、`test:property`（3/3）、`test:e2e`（7/7）、`test:acceptance`（7/7）、**`test:browser`**（71 passed / 1 flaky 重试通过 / 2 skipped / 0 failed）、`docs:check`、`size-governance` 双轨与 `git diff --check` 全绿。
  4. 同 PR 完成架构 §14 与 ADR-0003 定点更新（executable 隔离改为进程级与入口依赖闭包级）。
- **受影响合同**：全 API 160 条 HTTP/SSE 路由表、参数级 Zod 校验与错误信封、显式 body parser 安全顺序、Hook 认证幂等、模块边界 CI 门禁、架构 §14 与 ADR-0003。
- **核心文件**：`apps/backend/src/{app.module.ts,entries/api.ts,composition/http-ports.ts,shared/http/{schema-pipe,http-errors}.ts,modules/*/{controller,dto,ports,module.ts}}`、`apps/backend/test/{composition/{api-route-table,http-validation-and-guards,public-projection}.test.ts,modules/*/*.controller.test.ts}`、`scripts/ci/check-module-boundaries.ts`、`docs/architecture/0001-cosmos-foundation/part-13-17.md`、`docs/adr/0003-service-worker-api-boundaries.md`。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（已合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | **已完成（已合并）** | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | **已完成（已合并 `cef623a`）** | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | **已完成（已合并 `fbc75f3`）** | 阶段 3a 合并 + 维护者书面确认写入所有权、事务边界与 `catalog` 归属 | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | **已完成（待审阅提交/合并）** | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异 + `test:browser`） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage3b2-controller-split`（分支 `feat/task44-stage3b2-controller-split`）的阶段 3b-2 改动，确认是否提交、`--no-ff` 合并至 `master`。
2. 合并后推进阶段 3c：删除 8 个已合并的旧包/旧应用目录（`apps/{api,worker}`、`packages/{application,domain,storage-prisma,blob-store,agent-pi-ai,worker-admin,contracts,transport-http}`）与根 `package.json` 残留脚本，重生成 `bun.lock` 并核验全仓零旧包引用。
