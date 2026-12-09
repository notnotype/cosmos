# ADR-0037：Workspace `custom` HTML 安全沙箱 v1

- 状态：accepted
- 日期：2026-12-09
- 决策者：维护者 Otirik
- 关联提案：[`workspace-custom-html-sandbox-v1`](../proposals/workspace-custom-html-sandbox-v1.md)
- 关联文档：[`0034`](0034-artifact-revision-v1.md)（独立 Artifact 表边界）、[`0035`](0035-repo-layout-and-modular-boundaries.md)（模块化单体与 Web MVVM 边界）、[`0002-product-requirements.md`](../requirements/0002-product-requirements.md)（AGT-005/007/008/009/013、NFR-006）

## Context

`Workspace` v1 与 `Workspace Auto-Refresh` v1 已交付多源绑定、4 类固定结构化报告模板（`dossier`、`brief`、`timeline`、`learning`）、独立 `WorkspaceInteractionState` 及按工作区定时自动刷新，但 Phase 3 仍缺少第 5 类自定义可视化模板（`custom`，`AGT-007`）及可执行网页的浏览器隔离渲染与服务端校验边界（`AGT-008` / `NFR-006`）。为了在复用现有 `workspaces` 模块、`cosmos.workspace-synthesis@1` 耐久工作流与 11 条 `/api/v1/workspaces*` 路由的前提下支持本地交互页面（筛选、折叠、测验、内联 SVG 图表），同时阻断宿主 DOM/Storage/Cookie/API/公网逃逸与首屏看板性能退化，需固化 v1 安全隔离、存储与交互边界。

## Decision

### 1. 第 5 类模板与严格 JSON 包装合同

- `Workspace.kind` 扩展为 `["dossier", "brief", "timeline", "learning", "custom"]`（UI 文案「自定义页面」），零新增 HTTP 路由。
- `cosmos.workspace-synthesis@1` 在 `kind === "custom"` 时放宽单次调用输出上限至 `maxOutputTokens: 12000`（其余 4 类保持 `6000`），仍保持 `maxToolCalls: 0` 与 `tools: []`。
- Agent 仍必须输出严格 JSON 包裹 `{ headline, summary, html, evidence }`：`summary` ≤ 600 字符；`html` UTF-8 ≤ 256 KiB；`evidence` 必填 1–30 条且每条必须精确命中冻结 `snapshot.input.sources` 中未被省略的条目与块。

### 2. 双重隔离安全模型（服务端 fail-closed + 浏览器 opaque-origin `srcDoc`）

- **服务端发布前静态校验（`parse5` AST）**：解析模型输出后及 `publishTransaction` 落库前执行双重 fail-closed 检查——校验 UTF-8 字节数 ≤ 256 KiB、计算 `htmlEntrySha256`（纳入 `contentHash`）、拒绝 `<base>`/`<meta http-equiv>`/`<object>`/`<embed>`/`<applet>`/`<iframe>`/`<frame>`/`<frameset>`/`<portal>`、拒绝资源属性中的外部或非白名单 URL（仅允许 `#anchor` 与 `data:image/*`）、拒绝 `<a href>` 非 `#` 链接与 `javascript:`/`vbscript:` 协议、拒绝 CSS `@import` 与外部 `url(...)`。任一违规直接按 `malformed_payload` 拒绝发布，保留上一成功版本与用户交互状态；结构化日志仅记录错误码/原因类别，不记录原始 HTML。
- **浏览器运行时隔离容器（`WorkspaceCustomHtmlView`）**：Web 工作区详情页使用确定性封装生成 `srcDoc` 文档，在 `<head>` 首位强制注入不可被模型覆写的 CSP `<meta>`：
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'`。
  宿主同时注入只读 NeuroBook Light/Night CSS 变量与高度上报脚本，容器固定使用 `<iframe sandbox="allow-scripts" referrerPolicy="no-referrer">`（严禁 `allow-same-origin`、`allow-top-navigation`、`allow-popups`、`allow-forms`、`allow-modals` 等）。
- **只读高度同步**：宿主仅接受同时满足 `event.source === iframe.contentWindow`、`event.origin === "null"`、匹配当次随机挂载 `token` 且 `type === "cosmos:custom-height"` 的 `postMessage`，将高度钳制在 `[240, 4000]` px，忽略其余消息。
- **宿主 Provenance 外框**：沙箱上方由宿主直接渲染「隔离视图」标识、页面标题、`summary` 与可打开 `DeepReadEvidence` 的「来源证据」抽屉，保持 `AGT-009` 来源原文与 Agent 视图区分。

### 3. SQLite 增量存储、只读交互与看板卡片边界

- **SQLite 纯增量迁移 #52（`20261209100000_workspace_custom_html_sandbox`）**：在 `WorkspaceArtifactRevision` 新增 `renderMode TEXT NOT NULL DEFAULT 'report'`、`customPayloadJson TEXT NULL` 与 `htmlEntrySha256 TEXT NULL`；`custom_html` 版本将 `sectionsJson` 存为 `"[]"`，历史 `"report"` 行零回填。单事务原子发布、租约 fencing 与 `VACUUM INTO` 整库备份保持一致。
- **v1 无写回 Bridge**：沙箱内脚本仅支持本地临时交互，不开放写回 `WorkspaceInteractionState` 或读取宿主数据的跨帧 Bridge；持久清单与个人笔记继续由宿主侧既有面板与独立 CAS 端点维护。
- **首页看板仅展示卡片**：`workspace-list` 与 `spotlight` 在 `/` 上仅渲染标题与模板徽标（0 个 `<iframe>`），进入 `/workspaces/[id]` 后再挂载单个沙箱。

## Consequences

### 正面影响

- 零新增 HTTP 路由、零额外端口/子域名与零新增外部依赖（复用 `parse5`），即可在本地优先单机与 4-service Docker Compose 环境中交付可交互 `custom` 页面。
- 浏览器 opaque-origin `sandbox="allow-scripts"` 与不可覆写 CSP 构成不可绕过的运行时边界，配合服务端 `parse5` fail-closed 拦截与原子发布，确保失败或恶意载荷既无法落库也无法读取宿主 DOM/Storage/Cookie/API 或外联网络。

### 代价与约束

- `custom` 单页正文受限于 256 KiB 与单文件自包含内联模式，无法承载外部 CDN 资源、多文件静态目录或外部媒体文件。
- 沙箱内测验/筛选等状态刷新页面后不自动持久化至 `WorkspaceInteractionState`。
- `allow-scripts` + `script-src 'unsafe-inline'` 允许受限沙箱内任意内联计算（如 CPU 消耗），依赖标签页与只读 `postMessage` 白名单隔离影响范围。

## Revisit Gate

满足以下任一条件时应重新评估本 ADR：

1. 交付 `AGT-005` 的多文件可视化页面文件夹与附件包（`<dataRoot>/artifacts/` + `renderMode = "bundle"`），突破 256 KiB 与单文件约束。
2. 需要允许沙箱内交互组件受控读取宿主数据或持久化写回 `WorkspaceInteractionState`（引入带 schema 校验、CAS 版本号与防洪限流的受限 Bridge）。
3. 需要支持用户手工编写/上传 HTML 页面或跨多来源/多用户展示不可信第三方页面（评估独立隔离源域名）。

## 已同步规格

- [`docs/spec/README.md`](../spec/README.md)
- [`docs/spec/contracts/0001-public-contracts.md`](../spec/contracts/0001-public-contracts.md)
- [`docs/spec/interfaces/0005-web-client.md`](../spec/interfaces/0005-web-client.md)
- [`docs/spec/storage/0001-prisma-repository/part-03-persistence.md`](../spec/storage/0001-prisma-repository/part-03-persistence.md)
