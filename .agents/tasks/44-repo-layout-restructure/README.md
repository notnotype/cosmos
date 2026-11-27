# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：**closed**（2026-11-27 经维护者审阅确认合并 `9c24cb2` 并正式关闭；阶段 0–4 全部合入 `master`，主册 §9.1 整仓终态完成清单含离线 6 CI job 等价门禁与 `bun run test:docker` 全部实测通过，7 个已合并历史 `.worktree/task44-*` 目录已按授权清理）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
  - [ADR-0035 仓库目录布局与模块边界](../../../docs/adr/0035-repo-layout-and-modular-boundaries.md)（accepted，阶段 4 收口产出）

## 目标与非目标

- **目标**：按重写定位（D29，优先复用业务代码，必要时重写）把仓库重组为清晰、受静态门禁保护的长期结构：
  1. 根目录收敛至 27 项白名单（配置归 `config/`，文档归 `docs/`）。
  2. 前端 `apps/web` 按 9 域完整 MVVM 三层重构（路由薄壳 `page.tsx ≤ 40 行`、ESLint + `check-web-layers` 自动阻断越层）。
  3. 后端合并为模块化单体 `apps/backend`（12 业务模块无环 DAG、单表唯一写入者、跨模块 `UnitOfWork` 原子事务、API/Worker 双入口双进程独立运行与 3 项 CI 边界守卫）。
  4. 共享包收口为 `{api-views, plugin-sdk, logging}`，测试迁入各应用/包平行 `test/` 目录。
  5. 满足主册 §9.1 全部 5 组终态条件（含离线 6 CI job 等价门禁与至少 1 次 `bun run test:docker` 实跑通过）。
- **非目标**：不改变用户可见 HTTP 路由/字段/状态码（160 条零差异）、数据库 schema 与既有 46 条历史迁移、以及 API/Worker 物理隔离与失败语义；不顺带引入公网部署、新产品功能或未授权远端操作。

## 分阶段状态总览

| 阶段 | 分支 / 合并提交 | 状态 | 过程记录 |
| --- | --- | --- | --- |
| 阶段 0 · 冻结基线 | `master` 基线产物（`baselines/`） | **done** | [stages-0-to-1.md](walkthrough/stages-0-to-1.md) |
| 阶段 1 · 根目录与文档 | `feat/task44-stage1-root-docs` → `e4aa599` | **done（已合并）** | [stages-0-to-1.md](walkthrough/stages-0-to-1.md) |
| 阶段 2 · 前端 MVVM | `feat/task44-stage2-frontend-mvvm` → 已合并 | **done（已合并）** | [stages-2-to-3a.md](walkthrough/stages-2-to-3a.md) |
| 阶段 3a · 插件与 HTTP 合同 | `feat/task44-stage3a-plugin-api-views` → `cef623a` | **done（已合并）** | [stages-2-to-3a.md](walkthrough/stages-2-to-3a.md) |
| 阶段 3b-1 · 后端合并 | `feat/task44-stage3b1-backend-merge` → `fbc75f3` | **done（已合并）** | [stages-3b-to-3c.md](walkthrough/stages-3b-to-3c.md) |
| 阶段 3b-2 · 控制器拆分与 Zod Pipe | `feat/task44-stage3b2-controller-split` → `747df8e` | **done（已合并）** | [stages-3b-to-3c.md](walkthrough/stages-3b-to-3c.md) |
| 阶段 3c · 旧包清理 | `feat/task44-stage3c-legacy-cleanup` → `a30ad97` | **done（已合并）** | [stages-3b-to-3c.md](walkthrough/stages-3b-to-3c.md) |
| 阶段 4 · 全量收口 | `feat/task44-stage4-closure` → `9c24cb2` | **done（已合并）** | [walkthrough.md](walkthrough.md) |

## 收口与后续边界

- Task 44 目标范围内工作已全部合入 `master`（合并提交 `9c24cb2`）并正式关闭，7 个历史 `.worktree/task44-*` 工作树目录已清理。
- 仍属既有架构范围外的未验证项（远端 CI push 触发、真实 Provider 外部调用/计费、默认库生产升级迁移与公网认证部署）继续由 [`docs/status/README.md`](../../../docs/status/README.md) 追踪，不作为 Task 44 未完成项。
