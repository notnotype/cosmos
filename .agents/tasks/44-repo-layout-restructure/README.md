# Task 44：仓库目录重构（Repo Layout Restructure）

- **状态**：active（**阶段 3c · 旧包清理已完成并验证通过，待维护者审阅提交/合并与决定是否启动阶段 4 全量收口**）
- **编号分配**：44（维护者 2026-11-23 确认）
- **权威依据**：
  - [仓库目录重构主册](../../../docs/proposals/repo-layout-restructure-v1.md)（accepted，含 §9 统一阶段门禁总表与 §9.1 终态完成清单）
  - [后端合同分册](../../../docs/proposals/repo-layout-backend-contract-v1.md)（accepted）
  - [迁移风险分册](../../../docs/proposals/repo-layout-migration-hazards-v1.md)（accepted）
  - [需求决策记录 0003](../../../docs/requirements/0003-repo-layout-restructure.md)（D1–D33）
- **过程与验证唯一记录**：[`walkthrough.md`](walkthrough.md)（历史阶段分册见 [`walkthrough/stages-0-to-1.md`](walkthrough/stages-0-to-1.md) 与 [`walkthrough/stages-2-to-3a.md`](walkthrough/stages-2-to-3a.md)）

## 当前切片（阶段 3c · 旧包清理）

- **生命周期阶段**：阶段 3c（分支 `feat/task44-stage3c-legacy-cleanup`，工作区 `.worktree/task44-stage3c-legacy-cleanup`，基准 `747df8e`）
- **连贯目标**：物理删除已合并/已取代的 2 个旧应用目录（`apps/{api,worker}`）与 8 个旧包目录（`packages/{agent-pi-ai,application,blob-store,contracts,domain,storage-prisma,transport-http,worker-admin}`），清理根 `package.json` 残留脚本、4 份 Vitest 配置、`docker/Dockerfile` 与残留代码引用，重生成无告警 `bun.lock`，核验旧包零引用、D30 测试能力零丢失与全仓门禁。
- **可观察验收**：
  1. 目录终态：`apps/` 仅余 `{backend, web}`，`packages/` 仅余 `{api-views, logging, plugin-sdk}`，`plugins/` 为 `{collectors, rss}`；活跃代码与配置旧包名与旧应用路径引用为 0。
  2. 门禁实测：`bun install --frozen-lockfile`（0 warning）、`db:validate`、`db:generate`、`typecheck`、`lint:web`、3 项 `scripts/ci/check-*.ts`、`build`、`test`（235/235，含 `prisma-cli` 默认 tmpdir 7/7）、`test:property`（3/3）、`test:e2e`（7/7）、`test:acceptance`（7/7）、`docs:check`、`size-governance` 双轨与 `git diff --check` 全绿。
  3. **未验证项（按 D32 显式登记）**：本机 Docker daemon 未运行，`bun run test:docker` 尚未实跑，须在阶段 4 收口前补跑通过。
- **受影响合同**：工作区布局与锁文件、根构建/类型检查脚本、Vitest 别名、Docker COPY 清单、文档相对链接。
- **核心文件**：`package.json`、`bun.lock`、`config/vitest.*.config.ts`、`docker/Dockerfile`、`.github/workflows/ci.yml`、`scripts/acceptance/*`、`apps/backend/test/{composition/catalog-manifest-only,modules/provider/model-provider-*}.test.ts` 及 10 个被删除的旧目录。

## 阶段总览与门禁状态

| 阶段 | 状态 | 前置条件 | 门禁口径 |
| --- | --- | --- | --- |
| 0 · 冻结基线 | **已完成（已获确认）** | 维护者开工指令 + 编号 44 | `verify-phase0.ts` PASS + 文档/体积门禁绿 |
| 1 · 根目录与文档 | **已完成（已合并）** | 维护者确认阶段 0 根白名单、文档与测试基线 | 主册 §9 阶段 1 |
| 2 · 前端 MVVM | **已完成（已合并）** | 阶段 1 合并 + 阶段 0 前端基线确认 | 主册 §9 阶段 2（含 `test:browser`） |
| 3a · 插件与 HTTP 合同 | **已完成（已合并 `cef623a`）** | 阶段 2 合并 + 阶段 0 导出面基线确认 | 主册 §9 阶段 3a |
| 3b-1 · 后端合并 | **已完成（已合并 `fbc75f3`）** | 阶段 3a 合并 + 维护者书面确认写入所有权、事务边界与 `catalog` 归属 | 主册 §9 阶段 3b-1 |
| 3b-2 · 控制器拆分 | **已完成（已合并 `747df8e`）** | 阶段 3b-1 合并 | 主册 §9 阶段 3b-2（全量 160 路由零差异 + `test:browser`） |
| 3c · 旧包清理 | **已完成（待审阅提交/合并）** | 阶段 3b-2 合并 | 主册 §9 阶段 3c（Docker 缺环境按 D32 登记） |
| 4 · 全量收口 | 未开始 | 阶段 3c 合并 | 主册 §9.1 整仓终态完成清单全部勾选 |

## 下一步

1. 请维护者审阅 `.worktree/task44-stage3c-legacy-cleanup`（分支 `feat/task44-stage3c-legacy-cleanup`）的阶段 3c 改动，确认是否提交、`--no-ff` 合并至 `master`。
2. 合并后推进阶段 4 · 全量收口：新增仓库布局 ADR（拟 0035），收口代码约定、测试入口、`AGENTS.md`、文档导航、`docs/status/README.md` 与仓库地图，并逐项核销主册 §9.1 全量清单（含 `windows-smoke`、浏览器组件实验室与具备 Docker 环境后的 `test:docker`）。
