# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 0 已完成并获维护者审阅通过；进入阶段 1 · 根目录与文档**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（append-only）

## 当前切片（阶段 0 · 冻结基线）

- **生命周期阶段**：阶段 0（基线盘点、可重放校验脚本与前置决策确认）
- **连贯目标**：冻结全仓现状基线为机器可读 JSON 清单与零误差可重放校验脚本，供阶段 1–4 逐项零差异比对，并产出进 3b 前需维护者书面拍板的写入所有权、事务边界与 `catalog` 归属结论。
- **可观察验收**：
  1. `baselines/` 下 9 份机器可读清单覆盖根目录白名单、8 控制器 160 路由、54 张 Prisma 表 + 12 模块无环 DAG、206 后端生产文件、117 处 `$transaction()`、7 组导出面与 46 处外部路径引用、6 层 297 个测试、前端 43 键内联文案 / 27 个清零文件 / 6 项代码基线、以及 23 份迁移文档与 513 条受影响链接。
  2. `bun run .agents/tasks/44-repo-layout-restructure/baselines/verify-phase0.ts` 可重放且返回 `PASS`（退出码 0）。
  3. 阶段 0 未修改任何业务源码与生产目录，文档与代码体积门禁全绿。
- **受影响合同**：无业务合同变更（仅冻结基线与建立 Task 44）。
- **核心文件**：`baselines/*.json`、`baselines/verify-phase0.ts`、`README.md`、`walkthrough.md`。
- **验证层级**：基线重放脚本 + `bun run docs:check` + `scripts/size-governance.py`（docs + code）+ `git diff --check`。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | 未开始 | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | 未开始 | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | 未开始 | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | 未开始 | 阶段 3a 合并 + **维护者书面确认写入所有权、事务边界与 `catalog` 归属** | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | 未开始 | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异） |
| 3c · 旧包清理 | 未开始 | 阶段 3b-2 合并 | 主册 §9 阶段 3c |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 按维护者确认先执行选项 A（拆分既有超警戒线的 `story-deep-read-repository.test.ts`）恢复 CI 代码体积门禁全绿。
2. 在独立 worktree（`.worktree/task44-stage1-root-docs`）中实施**阶段 1 · 根目录与文档**。
