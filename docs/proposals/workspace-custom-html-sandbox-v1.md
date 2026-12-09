# Workspace `custom` HTML 安全沙箱（v1）

- 状态：accepted
- 日期：2026-12-09
- 决策者：维护者 Otirik
- 关联需求：PRD [`§7.7 AGT-005 / AGT-007 / AGT-008 / AGT-009 / AGT-013`](../requirements/0002-product-requirements/part-07-3.md)、[`§10 NFR-006 / §12 Phase 3`](../requirements/0002-product-requirements/part-10-12.md)
- 关联架构：[`§10.7 可视化页面安全`](../architecture/0001-cosmos-foundation/part-07-12.md)、[`信息领域模型 Workspace 模板`](../architecture/0002-information-model/part-05-10.md)
- 稳定决定：[`ADR-0037`](../adr/0037-workspace-custom-html-sandbox-v1.md)

## 问题、目标与非目标

`Workspace` v1 与 `Workspace Auto-Refresh` v1 已落地持续专题工作区的完整主链路（多源绑定、4 类结构化报告模板 `dossier`/`brief`/`timeline`/`learning`、独立清单与笔记交互状态、按工作区定时自动刷新、原子版本发布与看板接入），但 Phase 3 仍缺两项直接面向产品验收的拼图：

1. **第 5 类模板缺失（`AGT-007`）**：工作区目前只支持固定结构化 JSON/Markdown 报告，无法承载图表、交互筛选、卡片测验、可视化对比页等需要自定义布局与本地交互的页面形态（`custom`）。
2. **可执行网页安全沙箱缺失（`AGT-008` / `NFR-006` / Phase 3 验收第 4 条）**：系统尚无针对 Agent 生成 HTML/JS 的服务端校验器与浏览器隔离渲染容器，无法证明「Agent 页面默认不能访问宿主 DOM、文件系统、Secret、数据库或任意网络」。

本提案的目标是在复用现有 `workspaces` 业务模块与 `cosmos.workspace-synthesis@1` 耐久工作流的前提下，交付 **Workspace `custom` HTML 安全沙箱 v1**：

- 将 `Workspace.kind` 从 4 类扩展至 5 类（新增 `custom`，界面使用面向用户的产品文案「自定义页面」）。
- 允许 `custom` 工作区通过现有生成与定时刷新链路产出**单文件自包含 HTML 页面**，发布为不可变 `WorkspaceArtifactRevision`，并完整保留来源证据引用、SHA-256 哈希、生成模型与费用 provenance。
- 在 Web 工作区详情页通过**不透明源沙箱 `iframe`（`sandbox="allow-scripts"`）+ 服务端强制包裹的严格 CSP** 渲染，支持本地内联脚本与样式交互（如筛选、折叠、测验、SVG 图表），同时从浏览器安全模型层面阻断宿主访问、外部网络外联与导航逃逸。
- 维持既有失败不覆盖旧版（`AGT-013`）、历史版本切换、宿主侧 `WorkspaceInteractionState`（清单与笔记）跨刷新保留等全部合同不变。

明确的非目标（v1 不做）：

- **不做多文件页面文件夹或附件包**（`AGT-005` 的静态资源目录与附件包留待 v2 接入 `<dataRoot>/artifacts/`）。
- **不在沙箱内开放宿主数据/写入 Bridge**（架构 §10.7 的受限 Bridge 留待 v2；v1 沙箱只能做展示与页面内临时交互，持久清单/笔记继续由宿主侧既有面板管理，避免首版同时引入跨帧协议攻击面）。
- **不允许加载任何外部 CDN 资源、外部图片、字体或调用本机 `/api/v1/*`**（所有网络出口一律被 CSP 拦截）。
- **不提供用户手工在线编写/上传 HTML 的编辑器**（v1 仅接收工作流受控生成并通过校验的产物；同一安全渲染器可为后续人工页面复用）。
- **不触碰 Story Deep Read 的 `Artifact` / `ArtifactRevision` 表与路由**（继续遵守 Workspace 独立表边界，见 [ADR-0034](../adr/0034-artifact-revision-v1.md)）。
- **不在首页看板直接内嵌运行多个不可信 HTML `iframe`**（首页看板仅展示标题/摘要/模板标识卡片，点击进入 `/workspaces/[id]` 后再挂载单个沙箱，守住首屏预算与性能门禁）。

## 当前行为与证据

- [`packages/api-views/src/workspace.ts`](../../packages/api-views/src/workspace.ts)：`workspaceKindSchema` 仅定义 `["dossier", "brief", "timeline", "learning"]`；`workspaceLimits.maxReportBytes = 200 * 1024`；`workspaceRevisionDetailSchema` 只包含结构化 `sections`（1–8 节），没有内容形态判别或 HTML 载荷字段。
- [`apps/backend/prisma/schema.prisma`](../../apps/backend/prisma/schema.prisma)：`WorkspaceArtifactRevision` 仅存 `headline`、`sectionsJson`、`inputJson`、`contentHash`、provenance 与费用列；无 HTML 载荷或渲染模式列。
- [`apps/backend/src/modules/workspaces/application/workspace-preparation.ts`](../../apps/backend/src/modules/workspaces/application/workspace-preparation.ts)：`buildSystemPrompt` 明确禁止 HTML（`"No HTML, media, images, embeds, tables..."`），且所有模板共享 `maxOutputTokens: 6000`、`maxToolCalls: 0`。
- [`apps/backend/src/modules/workspaces/application/workspace-synthesis-workflow.ts`](../../apps/backend/src/modules/workspaces/application/workspace-synthesis-workflow.ts) 与 [`workspace-synthesis-publish.ts`](../../apps/backend/src/modules/workspaces/application/workspace-synthesis-publish.ts)：调用 `agent.invoke@2` 后固定用 `normalizeReportInput(JSON.parse(output.content))` 解析并校验每条 `evidence` 命中 `snapshot.input.sources`，再调用 `workspace-artifact.publish@1` 原子落库。
- [`apps/backend/src/modules/workspaces/adapters/workspace-synthesis-adapter.ts`](../../apps/backend/src/modules/workspaces/adapters/workspace-synthesis-adapter.ts)：`publishTransaction` 在单事务内验证租约 fence、创建不可变 `WorkspaceArtifactRevision`、CAS 释放 `Workspace.activeRunId` 并写入 `workspace.revision_published.v1` 领域事件；`Workspace` 备份由 `VACUUM INTO` 覆盖整个 SQLite 库。
- [`apps/backend/src/modules/workspaces/controller/workspaces.controller.ts`](../../apps/backend/src/modules/workspaces/controller/workspaces.controller.ts)：对外暴露 11 条 `/api/v1/workspaces*` 路由；`malformed_payload` / `invalid_configuration` 统一映射为不可重试 `400`。
- [`apps/web/src/features/workspaces/view/sections/workspace-report-view.tsx`](../../apps/web/src/features/workspaces/view/sections/workspace-report-view.tsx) 与 [`workspace-detail-page.tsx`](../../apps/web/src/features/workspaces/view/pages/workspace-detail-page.tsx)：仅渲染结构化 `sections` 与 `DeepReadEvidence` 证据抽屉，尚无隔离 `iframe` 渲染器；[`apps/web/next.config.ts`](../../apps/web/next.config.ts) 与 [`apps/backend/src/entries/api.ts`](../../apps/backend/src/entries/api.ts) 当前未设置独立沙箱响应头。

## 推荐方案与候选合同

### 1. 双重隔离安全模型（维护者已初选方向）

`custom` 页面采用**浏览器不透明源沙箱 + 不可覆盖 CSP 文档壳**两层纵深防御：

1. **宿主 `iframe` 属性（硬约束，不可放宽）**：
   - 使用 `srcDoc` 承载由宿主封装后的完整 HTML 文档。
   - `sandbox="allow-scripts"`：**严禁**添加 `allow-same-origin`、`allow-top-navigation`、`allow-top-navigation-by-user-activation`、`allow-popups`、`allow-popups-to-escape-sandbox`、`allow-forms`、`allow-modals`、`allow-downloads`、`allow-pointer-lock`。
   - `referrerPolicy="no-referrer"`，并附带标准无障碍标题 `title`（页面 `headline`）。
   - 安全效果：缺失 `allow-same-origin` 使页面运行在唯一不透明源（`origin === "null"`），浏览器同源策略从底层阻断访问 `window.parent.document`、`localStorage`、`sessionStorage`、Cookie 与宿主 IndexedDB。

2. **宿主确定性封装的严格 CSP（不可由模型覆写）**：
   - 无论模型输出完整文档还是片段，前端/共享封装函数始终以固定模板包装为最终 `srcDoc`，并在 `<head>` 第一行注入：
     ```text
     default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
     ```
   - 效果：彻底阻断 `fetch`、`XMLHttpRequest`、`WebSocket`、`EventSource`、`navigator.sendBeacon`、外链 `<script src>` / `<link>` / `<img>` / 音视频 / 字体、嵌套子帧与表单提交；允许内联 JS/CSS、内联 `<svg>` 与 `data:image/*` 静态图以支持本地图表与交互组件。
   - 同时由宿主注入一段固定只读主题变量样式（跟随当前 NeuroBook Light / Night 外观）与极简高度同步脚本，仅允许通过 `window.parent.postMessage({ type: "cosmos:custom-height", token, height }, "*")` 回报正文高度；宿主必须同时校验 `event.source === iframe.contentWindow`、`event.origin === "null"` 与本次挂载随机生成的 `token`，并将高度钳制在 `[240, 4000]` px，忽略其他一切消息。

3. **服务端发布前静态校验（零新增依赖，复用已有 `parse5`）**：
   - 在 `cosmos.workspace-synthesis@1` 解析模型输出后、`workspace-artifact.publish@1` 落库前，使用仓库已有依赖 `parse5` 做 AST 级校验与规范化（fail-closed，任何违规直接按 `malformed_payload` 拒绝发布，不静默清理伪装成功）：
     - 载荷非空且 UTF-8 字节数 `≤ 256 KiB`（`workspaceLimits.maxCustomHtmlBytes = 256 * 1024`）；
     - 禁止出现 `<base>`、`<meta http-equiv>`（防止覆写 CSP 或注入 `refresh` 跳转）、`<object>`、`<embed>`、`<applet>`、`<iframe>`、`<frame>`、`<frameset>`、`<portal>`；
     - 禁止在资源属性（`src`、`srcset`、`href` 于 `<link>`/`<area>`、`poster`、`action`、`formaction`、`ping`、`xlink:href`）出现外部网络或非白名单协议 URL（仅允许文档内 `#anchor` 与 `data:image/*`；严禁 `http:`、`https:`、`//`、`ws:`、`wss:`、`ftp:`、`file:`、`blob:`、`javascript:`、`vbscript:`）；
     - 禁止普通 `<a>` 链接携带 `javascript:` / `vbscript:` 协议（允许纯文内 `#anchor`；若需展示原文出处，统一通过宿主外框的「来源证据」抽屉查看，避免沙箱内点击外链无响应造成困惑）；
     - 禁止内联 `<style>` 或 `style` 属性内出现 `url(http...)` / `url(//...)` / `@import` 外部请求。
   - **说明**：服务端校验是第一道防线（防明显违规内容落库、早失败保旧版），真正不可绕过的运行时安全边界是浏览器的 `opaque-origin sandbox + CSP`；即便极端 CSS/JS 技巧绕过静态扫描，运行时仍被浏览器完全拦截。

### 2. Agent 输出合同与可追溯性（守住 `AGT-005` / `AGT-009`）

为避免 `custom` 页面变成「无出处、无摘要的黑盒 HTML」，`custom` 模板在 `cosmos.workspace-synthesis@1` 中仍要求模型输出**严格 JSON 包裹**：

```json
{
  "headline": "页面标题（纯文本，1–300 字）",
  "summary": "页面概览与观点提示（纯文本，1–600 字，供列表/看板/降级展示）",
  "html": "自包含单页 HTML（UTF-8 ≤ 256 KiB）",
  "evidence": [
    {
      "entryId": "冻结输入中的 entryId",
      "entryRevisionId": "冻结输入中的 entryRevisionId",
      "representationVersion": 1,
      "blockId": "冻结输入中的 blockId（可选）"
    }
  ]
}
```

- **出处强校验**：`evidence` 必填（1–30 条），且每条必须精确命中本次冻结 `snapshot.input.sources` 中未被省略的条目与块，沿用现有 `assertWorkspaceEvidence` 合同；缺失或伪造引用一律 `malformed_payload` 失败并保留旧版。
- **输出预算**：仅当 `workspaceKind === "custom"` 时，`workspaceSynthesisWorkflowInputSchema` 允许 `maxOutputTokens: 12000`（原 4 类报告维持 `6000` 不变），继续保持 `maxToolCalls: 0` 与 `tools: []`。
- **宿主外框 provenance**：`/workspaces/[id]` 在沙箱 `iframe` 上方由宿主直接渲染标题、`Agent 生成的隔离自定义页面` 提示条、版本号、模型/时间/费用信息、历史版本切换器以及可点击核对原文的「来源证据」抽屉（复用 `DeepReadEvidence`），确保用户始终区分来源原文与 Agent 页面。

### 3. 数据模型与接口合同（零新增路由，1 次纯增量迁移）

- **Prisma 纯增量迁移（#52）**：在 `WorkspaceArtifactRevision` 上新增 3 列（既有全部历史行零回填，自动视为 `"report"`）：
  - `renderMode String @default("report")`（取值 `"report"` | `"custom_html"`）
  - `customPayloadJson String?`（仅 `renderMode = "custom_html"` 非空，存校验后的 `{ summary, html, byteSize, evidence }` JSON）
  - `htmlEntrySha256 String?`（仅 `renderMode = "custom_html"` 非空，存 `sha256(html)` hex，并纳入 `contentHash` 计算）
- **历史 `sectionsJson` 兼容**：`custom_html` 版本的 `sectionsJson` 存空数组 `"[]"`，不破坏既有非空列约束与旧读取路径检查。
- **公开契约（`@cosmos/api-views`）**：
  - `workspaceKindSchema` 扩展为 `["dossier", "brief", "timeline", "learning", "custom"]`；
  - 新增 `workspaceRenderModeSchema = z.enum(["report", "custom_html"])`、`workspaceCustomPageSchema`（`summary`, `html`, `htmlSha256`, `byteSize`, `evidence`）；
  - `workspaceLimits` 新增 `maxCustomHtmlBytes: 256 * 1024`、`maxCustomSummaryLength: 600`、`maxCustomEvidence: 30`；
  - `workspaceRevisionSummarySchema` 新增 `renderMode`（默认 `"report"`）；
  - `workspaceRevisionDetailSchema` 新增 `renderMode` 与可选 `customPage`（通过 `superRefine` 强约束：`renderMode === "report"` 时 `sections.length >= 1` 且无 `customPage`；`renderMode === "custom_html"` 时 `customPage` 必填且 `sections` 为 `[]`）；
  - 现有 11 条 `/api/v1/workspaces*` 路由与 `WorkspacesClient` 方法签名不变（零新增路由），`POST /workspaces`、`PATCH /workspaces/:id` 与 `GET /workspaces/:id/revisions/:revision` 自动支持 `custom` 与 `customPage`；
  - 看板 `workspace-list` 与 `spotlight` 卡片继续只读摘要字段（展示 `title`、`kind` 徽标与最近版本 `headline`），不内嵌运行沙箱。
- **安全事件与脱敏日志**：静态校验拒绝或发布失败只记录结构化错误码与原因类别（如 `disallowed_tag`、`external_url`、`size_exceeded`），严禁将原始 HTML 正文写入日志。

## 选项与取舍

| 维度 | 推荐方案（本提案） | 备选方案 | 取舍理由 |
| --- | --- | --- | --- |
| 沙箱承载方式 | `iframe srcDoc` + `sandbox="allow-scripts"`（无 `allow-same-origin`）+ 文档内置 CSP | 独立端口/子域名 HTTP 端点返回 HTML + 响应头 CSP | Cosmos 是本地优先单机/Compose 应用，新增第二套独立源会显著增加端口映射、CORS 与反向代理运维复杂度；opaque-origin `srcDoc` + 严格 CSP 零运维即可满足隔离语义 |
| 脚本执行权限 | 允许内联 JS（`allow-scripts` + 严格禁网禁同源） | `sandbox=""` 纯静态无脚本 | 维护者已确认需要支持图表、筛选、折叠、测验等本地交互；纯静态无法覆盖 `AGT-007` 典型场景 |
| HTML 存储位置 | SQLite `WorkspaceArtifactRevision` 新增可空列（上限 256 KiB） | 写入 `<dataRoot>/artifacts/` 磁盘文件 + 静态文件路由 | SQLite 单事务原子发布、CAS 清理与 `VACUUM INTO` 备份恢复天然一致；256 KiB 单页体积可控；v2 多文件包再引入 `renderMode = "bundle"` 落 `artifactRoot` |
| 沙箱与宿主交互 | v1 仅允许只读高度回传 `postMessage`；持久清单/笔记留在宿主面板 | v1 开放沙箱写 `WorkspaceInteractionState` Bridge | 首版聚焦把隔离安全合同冻牢并跑通攻防验收；跨帧写协议涉及版本校验、防洪与篡改审计，留待 v2 独立提案 |
| 首页看板展示 | 仅显示卡片摘要与模板标识，进 `/workspaces/[id]` 挂载沙箱 | 在首页看板直接内嵌运行多个 `iframe` | 避免拖垮首页首屏预算（≤322 KB JS / ≤300ms 路由切换）与多页面并发沙箱资源占用 |

## 数据、接口、安全、迁移、发布与回滚影响

- **数据与迁移**：新增第 52 号纯增量 SQLite 迁移（仅对 `WorkspaceArtifactRevision` 执行 `ALTER TABLE ADD COLUMN`），零数据回填、零锁表重构；既有 4 类工作区及历史版本零影响。
- **接口与向后兼容**：`WorkspacesController` 11 路由保持不变；`@cosmos/api-views` 需同步更新 `entry-surface.txt`；所有新增响应字段均兼容旧版 `"report"` 语义。
- **安全与攻防验收边界**：实现阶段必须通过真实浏览器 E2E（隔离 Worker 合成夹具）证明：
  1. 恶意脚本尝试读取 `window.parent.document`、`window.top.location`、`localStorage`、`document.cookie` 全部被拒绝；
  2. 恶意脚本尝试向本机 API（`127.0.0.1:<apiPort>/api/v1/health`）或公网发起 `fetch`/`XHR`/`WebSocket`/`Image` 请求全部被 CSP 拦截，后端 API 收到 0 次越权请求；
  3. 含 `<base>`、`<meta http-equiv>`、`<iframe>`、`<script src="https://...">` 或超 256 KiB 的生成结果在发布前被服务端 `parse5` 校验拦截（`malformed_payload`），且上一成功发布版本与用户交互状态完好无损；
  4. 合法内联脚本交互（切换视图/筛选/折叠）正常响应，定时自动刷新与取消同样适用于 `custom` 工作区。
- **发布与回滚**：不改动 Docker Compose 拓扑、环境变量或启动入口；若发现严重安全缺陷，只需在后端入口临时禁用 `kind === "custom"` 生成并在前端切换为只读 `headline + summary` 降级卡片，无需回滚数据库结构。

## 对稳定文档的预期改动（仅在 `accepted` 后执行）

- 新增 [`docs/adr/0037-workspace-custom-html-sandbox-v1.md`](../adr/README.md) 并在 [`docs/adr/README.md`](../adr/README.md) 登记长期安全隔离与存储决定。
- 更新 [`docs/requirements/0002-product-requirements/part-07-3.md`](../requirements/0002-product-requirements/part-07-3.md) 切片注记（不改写原始需求行）。
- 更新 [`docs/architecture/0001-cosmos-foundation/part-07-12.md`](../architecture/0001-cosmos-foundation/part-07-12.md) §10.7，标明 v1 单页 `srcDoc` 隔离实现边界与 v2 多文件包/受限 Bridge 边界。
- 代码与测试落地后，同步 [`docs/spec/README.md`](../spec/README.md)、[`docs/spec/contracts/0001-public-contracts.md`](../spec/contracts/0001-public-contracts.md)、[`docs/spec/interfaces/0002-product-api-http.md`](../spec/interfaces/0002-product-api-http.md)、[`docs/spec/interfaces/0005-web-client.md`](../spec/interfaces/0005-web-client.md)、[`docs/spec/storage/0001-prisma-repository/part-03-persistence.md`](../spec/storage/0001-prisma-repository/part-03-persistence.md) 与 [`docs/status/README.md`](../status/README.md)。

## 待拍板问题（评审检查表）

请维护者在批准本提案为 `accepted` 前确认以下 3 项边界（已按推荐值写进正文）：

1. **存储位置与上限**：单页 HTML（上限 `256 KiB`）存 SQLite `WorkspaceArtifactRevision`（单事务原子发布 + 自动纳入 `VACUUM INTO` 备份），还是改为落盘到 `<dataRoot>/artifacts/`？
2. **交互状态边界**：v1 是否保持「沙箱内仅本地临时交互 + 宿主侧管理持久清单/笔记」，把沙箱写回 `WorkspaceInteractionState` 的 Bridge 留给 v2？
3. **看板渲染边界**：首页看板对 `custom` 工作区仅展示摘要卡片、进入 `/workspaces/[id]` 后再挂载沙箱 `iframe`，是否接受？

## 决策记录

- **2026-12-09（起草进入 `reviewing`）**：维护者 Otirik 选定下一主线为 `Workspace custom HTML 安全沙箱 v1`，明确安全模式为「允许内联脚本 + opaque-origin 严格隔离（`sandbox="allow-scripts"` + 严格 CSP）」，并要求先完成 Proposal 评审再申请独立 worktree/branch 实施。
- **2026-12-09（accepted 并完成 worktree 实现）**：维护者 Otirik 批准全部 3 项边界并授权在独立 worktree（`.worktree/workspace-custom-html-sandbox` / `feat/workspace-custom-html-sandbox`）实施：1) 256 KiB 单页 HTML 随 `WorkspaceArtifactRevision` 存 SQLite（迁移 #52）以保持单事务原子发布与 `VACUUM INTO` 一致性；2) v1 保持沙箱内仅本地临时交互、不开放写回 `WorkspaceInteractionState` 的 Bridge；3) 首页看板对 `custom` 工作区仅展示卡片与徽标，进入 `/workspaces/[id]` 后再挂载单个沙箱 `iframe`。稳定决定已固化为 [ADR-0037](../adr/0037-workspace-custom-html-sandbox-v1.md)。
