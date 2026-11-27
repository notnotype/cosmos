# Task 44 Walkthrough：仓库目录重构

> 本文件为 Task 44（**closed，2026-11-27 合入 `master` `9c24cb2` 并正式关闭**）终态收口主记录；早期阶段（阶段 0–3c）按体积治理规范（≤ 30 KB）封口归档至子分册：
>
> | 分册 | 覆盖范围 | 封口状态 |
> | --- | --- | --- |
> | [阶段 0 与阶段 1 记录](walkthrough/stages-0-to-1.md) | 阶段 0 基线冻结、首轮确认、选项 A 拆测试、阶段 1 根目录与文档迁移 | 已封口（2026-11-25） |
> | [阶段 2 与阶段 3a 记录](walkthrough/stages-2-to-3a.md) | 阶段 2 前端 MVVM 重构、阶段 3a `@cosmos/api-views` 与 `@cosmos/plugin-sdk` 拆包（已合并 `cef623a`） | 已封口（2026-11-25） |
> | [阶段 3b-1、3b-2 与 3c 记录](walkthrough/stages-3b-to-3c.md) | 阶段 3b-1 后端合并（`fbc75f3`）、阶段 3b-2 控制器拆分（`747df8e`）、阶段 3c 旧包清理（`a30ad97`） | 已封口（2026-11-27） |

---

## 16. 阶段 4 · 全量收口（2026-11-27）

### 16.1 实施内容（worktree `.worktree/task44-stage4-closure`，分支 `feat/task44-stage4-closure`，基准 `a30ad97`）

1. **新增稳定架构决定 ADR-0035 并同步 ADR 索引**：
   - 新增 [`docs/adr/0035-repo-layout-and-modular-boundaries.md`](../../../docs/adr/0035-repo-layout-and-modular-boundaries.md)，固化 27 项根目录白名单、7 工作区收口（`apps/{web,backend}`、`packages/{api-views,plugin-sdk,logging}`、`plugins/{rss,collectors}`）、Web 9 域 MVVM、Backend 12 模块无环 DAG + 双进程双入口 + `UnitOfWork`、平行镜像 `test/` 目录、CI 边界守卫与 Revisit Gate。
   - 更新 [`docs/adr/README.md`](../../../docs/adr/README.md)，补登记既有 `0034-artifact-revision-v1.md` 与新增 `0035-repo-layout-and-modular-boundaries.md`。
2. **收口规范、测试入口、根 `AGENTS.md`、导航与仓库地图**：
   - 更新 [`docs/standards/code-conventions.md`](../../../docs/standards/code-conventions.md)，写入现行工作区收口、Web MVVM、Backend 12 模块 DAG、禁止杂物桶目录与测试分离约束。
   - 更新 [`docs/testing/README.md`](../../../docs/testing/README.md)，清理旧 `apps/api/dist/main.js`、`build:api` 与 `PROJECT-STATUS.md` 展示文字，对齐 `config/` 测试配置、`apps/backend/dist/entries/{api,worker}.js` 与 `build:backend`。
   - 更新根 [`AGENTS.md`](../../../AGENTS.md)，增加「目录布局与文件放置」触发规则，并将门禁与高风险目录切换至现行路径（`packages/{api-views,plugin-sdk}/**`、`apps/backend/{prisma,src/entries,src/composition,src/modules,src/worker,src/shared/storage}/**`）。
   - 更新 [`docs/README.md`](../../../docs/README.md) 与根 [`README.md`](../../../README.md)（补充仓库布局现状与 ADR-0035 入口），并通过 `python scripts/size-governance.py --map` 重新生成 LF 格式的 [`docs/doc-governance/repo-map.json`](../../../docs/doc-governance/repo-map.json)（由 38 目录收敛为 25 目录）。
   - 更新 [`docs/status/README.md`](../../../docs/status/README.md) 与 [`.agents/tasks/README.md`](../README.md)，记录 Task 44 终态收口、实测全量离线门禁与 Docker 验收结果。
3. **修复 `docker/Dockerfile` runtime 阶段缺失 OpenSSL 的真实容器启动故障**：
   - 首次实跑 `bun run test:docker` 时，4 个镜像全部构建成功、`rss-fixture` 健康、46 条 Prisma migration 全部应用成功，但 `api` 容器因 `node:24-bookworm-slim` 默认未安装 `openssl` 导致 Prisma 误判 `debian-openssl-1.1.x` 而无法加载 build 阶段（`oven/bun:1.4.2`）生成的 `debian-openssl-3.0.x` Query Engine，退出码 1。
   - 在 `docker/Dockerfile` 的 `runtime` 阶段补装 `openssl` 与 `ca-certificates`（清理 apt 缓存），并移除过时的未验证注释；随后重跑 `bun run test:docker` 全链路通过。

### 16.2 全量离线门禁与 Docker 实跑记录（阶段 4）

| 检查项 / 命令 | 实际结果 |
| --- | --- |
| 根目录白名单比对（对比 `baselines/root-whitelist.json` 27 项） | **PASS**（27/27 零差异） |
| 工作区终态与旧目录清零（`apps/`、`packages/`、`plugins/`、`apps/web/src/{app/home,app/(shell)/home,lib}`） | **PASS**（`apps/{backend,web}`、`packages/{api-views,logging,plugin-sdk}`、`plugins/{collectors,rss}`，3 旧目录均不存在） |
| 治理基线清零（`docs-baseline.json` 与 `code-baseline.json`） | **PASS**（`docs-baseline` 无 `CONTEXT.md`；`code-baseline` 已移除 4 个拆分旧键，仅余 2 存量项） |
| `bun install --frozen-lockfile` | **PASS**（931 packages installed，0 warning） |
| `bun run db:validate && bun run db:generate` | **PASS**（`apps/backend/prisma/schema.prisma` 有效，Prisma Client 6.19.3 生成通过） |
| `bun run typecheck` | **PASS**（全仓 7 工作区 + `apps/backend/test` + `apps/web` 0 error） |
| `bun run lint:web` | **PASS**（ESLint 0 error + `check-web-layers.ts` PASS） |
| 3 项后端 CI 边界检查（`check-entry-closure` / `check-module-boundaries` / `check-shared`） | **PASS**（API 闭包 256 文件 0 违例；12 模块 279 文件 0 越界 0 环；5 个 shared primitives 全 ≥2 消费且 0 禁止目录） |
| `bun run build` | **PASS**（`build:packages` + `build:backend` + `build:web` 全绿） |
| `bun run test`（带 `TMPDIR="$PWD/.agent/tmp/vt"`）+ `prisma-cli.test.ts` 默认 tmpdir | **PASS**（234/235 文件 / 1529/1532 用例 PASS；`prisma-cli.test.ts` 在仓库外默认 tmpdir 隔离实跑 **7/7 PASS**，合计 235/235 文件、1536/1536 等价通过） |
| `bun run test:property` | **PASS**（3/3 文件，4/4 用例） |
| `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/smoke-node.ps1`（本机前置 `bun.exe` 路径 + 可写隔离 `TEMP`） | **PASS**（46 migrations、`durableRunStatus: "succeeded"`、`feedItems: 3`、`searchItems: 1`、SSE 双事件、结构化脱敏日志与 400/404 全过） |
| `bun run test:e2e` | **PASS**（7/7 文件，13/13 进程 E2E，70.25s） |
| `env -u COSMOS_TEST_API_KEY -u COSMOS_AGENT_API_KEY bun run test:acceptance` | **PASS**（7/7 文件，90/90 验收用例，217.74s） |
| `bun run test:browser:component-lab` | **PASS**（64/64 passed，51.5s） |
| `bun run test:browser` | **PASS**（72 passed，2 skipped（暂停的 390px 移动端断言），0 failed，0 flaky，4.3m） |
| `bun run test:docker`（Docker 29.7.2 linux/x86_64） | **PASS**（`Docker acceptance passed: API, Web, Worker, RSS Run and Feed.`，4 容器构建/健康检查/共享卷/RSS 抓取/Feed 验证与清理全绿，296.86s） |
| `bun run docs:check` & `bun run docs:check --all` & `bun run docs:check:ci --base 747df8e` | **PASS**（见终检输出，零断链、零锚点失败、分册元数据与新增空白全绿） |
| `python scripts/size-governance.py`（docs + code/tests 双轨） | **PASS**（零新增超标） |
| `git diff --check` | **PASS** |

---

## 17. 主册 §9.1 整仓终态完成清单逐项核销

| §9.1 完成条件 | 核销状态 | 证据落点 |
| --- | --- | --- |
| 1. 目录与清理（27 项根白名单、`apps/{web,backend}`、`packages/{api-views,plugin-sdk,logging}`、3 个 Web 旧目录清零、活跃旧包名引用为 0） | **已核销（PASS）** | 阶段 3c §15.2 + 阶段 4 §16.2 白名单与清零实测 |
| 2. 治理与自动门禁（`docs-baseline` 无 `CONTEXT.md`、`code-baseline` 移除 4 旧键且 0 新增超标、前端 MVVM 与后端 3 项检查已在 CI 生效） | **已核销（PASS）** | `.github/workflows/ci.yml` + `apps/web/eslint.config.mjs` + 阶段 4 双轨 size-governance 实测 |
| 3. 离线全量门禁（对齐 CI 全部 6 个 job：`docs`、`quality`、`acceptance`、`e2e`、`browser` + `component-lab`、`windows-smoke` 全绿） | **已核销（PASS）** | 阶段 4 §16.2 逐命令实测全绿（无失败、无未运行项） |
| 4. 容器验证（具备 Docker 环境至少实跑通过 1 次 `bun run test:docker`） | **已核销（PASS）** | 阶段 4 §16.2 修复 `docker/Dockerfile` OpenSSL 后实跑通过（`docker_exit=0`） |
| 5. 覆盖与留证（重写模块均有“旧测试能力 → 新测试落点”映射、E2E/浏览器/验收零丢失、walkthrough 与 `docs/status/README.md` 完整记录） | **已核销（PASS）** | 阶段 2/3a/3b-1/3b-2/3c 能力映射分册 + 本节 + `docs/status/README.md` |

### 17.1 本机环境说明与未覆盖范围边界

- **本机环境差异说明**（非产品缺陷，CI Linux/Windows Runner 不存在该限制）：
  - 当前沙箱默认系统 `TEMP` 不可写，Vitest 与 `smoke-node.ps1` 将临时目录重定向至 `.agent/tmp/*`；其中 `prisma-cli.test.ts` 3 条需在仓库外部临时目录验证祖先 `node_modules` 缺席语义，已在默认 OS tmpdir 单跑 **7/7 PASS**。
  - 本机 PATH 中 `C:\Program Files\nodejs\bun` POSIX shim 位于 `C:\Users\Otirik\.bun\bin\bun.exe` 之前，运行 `smoke-node.ps1` 时将 `C:\Users\Otirik\.bun\bin` 前置以供 `Start-Process` 启动真实 Win32 `bun.exe`。
  - 本机 shell 预置 `COSMOS_TEST_API_KEY`/`COSMOS_AGENT_API_KEY`，运行 `test:acceptance` 前按安全护栏测试合同显式清除。
- **既有架构范围外未验边界（沿用 `docs/status/README.md` 声明）**：真实公网长时定时抓取、真实 Provider 计费/生产库升级迁移、公网认证发布部署与远端 CI push 触发（需合并并 push 后由 GitHub Actions 自动验证）。
- **文档影响结论 — 需更新（已在本切片完成）**：新增 ADR-0035，更新 ADR 索引、代码约定、测试入口、根 `AGENTS.md`、`docs/README.md`、根 `README.md`、`docs/doc-governance/repo-map.json`、`docs/status/README.md`、`.agents/tasks/README.md` 与 Task 44 `README.md` / `walkthrough.md` / `walkthrough/stages-3b-to-3c.md`。

### 17.2 关闭记录（2026-11-27）

- 维护者审阅并提交阶段 4（`dc1b1f9`）、合并至 `master`（`9c24cb2`），授权将 Task 44 正式标记为 `closed` 并清理 7 个已合并且干净的历史 `.worktree/task44-*` 目录。
