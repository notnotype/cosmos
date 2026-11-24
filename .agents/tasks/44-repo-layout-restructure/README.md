# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 2 · 前端 MVVM 已在独立 worktree 完成并验证通过，待维护者审阅决定提交/合并与启动阶段 3a/3b**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（append-only）

## 当前切片（阶段 2 · 前端 MVVM）

- **生命周期阶段**：阶段 2（分支 `feat/task44-stage2-frontend-mvvm`，工作区 `.worktree/task44-stage2-frontend-mvvm`，基线 `e4aa599688`）
- **连贯目标**：把 `apps/web/src` 收敛为 `app/`（路由壳）+ `features/<域>/{model,view,viewmodel}`（9 个业务域）+ `shared/`（跨域 UI、主题、文案、HTTP 客户端）+ `lab/`（组件实验室）；前端测试迁到 `apps/web/test/{browser,lab,unit}`，6 份测试配置集中到 `config/`；拆分 3 个超警戒线前端文件并从 `code-baseline.json` 移除对应键。
- **可观察验收**：
  1. `lint:web`（eslint 0 error + `scripts/ci/check-web-layers.ts`）通过：View 不得取 HTTP 单例、跨域只走各域 `index.ts`（路由页 `view/pages/**` 作为组合根例外）、`app/home`、`app/(shell)/home`、`src/lib` 三个旧目录已不存在。
  2. `bun run typecheck`、`bun run test`（1598 passed）、`bunx vitest run apps/web/test`（253 passed）、`test:browser:component-lab`（64）、`test:browser`（71 passed / 2 skipped）全部通过；首屏 JS 实测 313.1 KB，在 E7 预算 328.1 KB 内。
  3. `size-governance`（code+tests）PASS 且 `code-baseline.json` 从 6 条降至 3 条；`docs:check` 零失败（含 19 份文档 93 条旧路径链接修复）。
- **受影响合同**：前端目录与分层合同（`apps/web/eslint.config.mjs`、`scripts/ci/check-web-layers.ts`）、测试入口路径（`apps/web/test/**`、`config/*`）、文案与体积基线（`inline-copy-baseline.json`、`code-baseline.json`）。
- **核心文件**：`apps/web/src/{app,features,shared,lab}/**`、`apps/web/test/**`、`apps/web/{eslint.config.mjs,tsconfig.json}`、`scripts/ci/check-web-layers.ts`、`docs/doc-governance/code-baseline.json`。
- **验证层级**：`lint:web` + `typecheck` + 全仓单测 + web 单测 + 组件实验室 + 浏览器验收（含首屏预算）+ `build:web` + `docs:check` + `size-governance` + `git diff --check`。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（已合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | **已完成（待审阅提交/合并）** | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | 未开始 | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | 未开始 | 阶段 3a 合并 + **维护者书面确认写入所有权、事务边界与 `catalog` 归属** | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | 未开始 | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage2-frontend-mvvm`（分支 `feat/task44-stage2-frontend-mvvm`）的阶段 2 改动，确认是否提交、合并至 `master` 并清理阶段 2 worktree（提交后将在提交态补跑 `bun run docs:check:ci`）。
2. 阶段 2 合并后，按主册 §9 启动阶段 3a（插件与 HTTP 合同）与 3b（后端 `modules/` 拆分）；3b-1 开工前仍需维护者书面确认写入所有权、事务边界与 `catalog` 归属。
