# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 1 · 根目录与文档已在独立 worktree 完成并验证通过，待维护者审阅决定提交/合并与启动阶段 2**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（append-only）

## 当前切片（阶段 1 · 根目录与文档）

- **生命周期阶段**：阶段 1（分支 `feat/task44-stage1-root-docs`，工作区 `.worktree/task44-stage1-root-docs`，基线 `e4aa599688`）
- **连贯目标**：将 4 份 Vitest 与 2 份 Playwright 配置迁入 `config/`（根留 `vitest.config.ts` 薄转发），拆分 `CONTEXT.md` 至 `docs/workbench/` 并移出 `docs-baseline.json`，迁移 `PROJECT-STATUS*` 至 `docs/status/`、`Phase-2-UNDO*` 至 `docs/history/`、`docs/{aegis,superpowers}` 至 `docs/research/history/`，同步修复全仓活跃文档链接、分册元数据与 `scripts/documentation-check` 规则及单测。
- **可观察验收**：
  1. 6 层测试运行器发现清单（unit 241 / property 3 / e2e 7 / acceptance 7 / browser 31 / componentLab 9 = 298 文件）与阶段 0 基线零差异。
  2. `bun run scripts/check-documentation.ts --all`（1399 文件、全量活跃锚点）0 失败；`scripts/documentation-check` 单测 50/50 全绿；docs 与 code+tests 双轨体积门禁均 PASS（`docs-baseline.json` 移除 `CONTEXT.md`）。
  3. 根目录非忽略跟踪条目降至 29 项（终态白名单 27 项 + 待阶段 2/3b 迁移的 `e2e/`、`fixtures/`），零业务代码改动。
- **受影响合同**：文档导航与检查合同（`docs/status/README.md`、`docs/workbench/README.md`、`scripts/documentation-check`）、测试配置入口路径（`config/*`、`package.json`）。
- **核心文件**：`config/*`、`vitest.config.ts`、`package.json`、`docs/{status,workbench,history,research/history}/**`、`docs/doc-governance/docs-baseline.json`、`scripts/documentation-check/**`、`README.md`、`AGENTS.md`、`docs/README.md`。
- **验证层级**：6 层测试发现零差异 + `scripts/documentation-check` 单测 + `docs:check --all` + 双轨 `size-governance.py` + `git diff --check`。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（待审阅提交/合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | 未开始 | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | 未开始 | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | 未开始 | 阶段 3a 合并 + **维护者书面确认写入所有权、事务边界与 `catalog` 归属** | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | 未开始 | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage1-root-docs`（分支 `feat/task44-stage1-root-docs`）的阶段 1 改动，确认是否提交、合并至 `master` 并清理阶段 1 worktree（提交后将在提交态补跑 `bun run docs:check:ci`）。
2. 阶段 1 合并后，按主册 §9 启动**阶段 2 · 前端 MVVM**。
