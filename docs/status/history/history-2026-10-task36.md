---
parent: docs/status/README.md
range: 2026-10 Task 36 已完成快照
sealed_at: 2026-10-05
tags: [project-status, history, task36]
tokens: 700
---

# 2026-10 Task36 已完成快照

本册保存项目状态的历史完成记录；当前边界见 [PROJECT-STATUS](../README.md)。封口后只读。

**Task 36（阅读页版面、对象详情页与外壳 UI）已完成**（2026-10-05）：阅读页两栏（**视口 80% 居中、左右 3:1、正文撑满左栏**，34em 行宽合同废止）、右栏按 C→B→A→D 分段**且四段各有段标题**、分隔线全仓统一、**全站回执改 toast**；归并改可搜索目标、两个对象详情页可用、标签改名完整竖切；外壳 UI 随后续需求改（顶栏 64 px + 2.5em 间隔 + 暖纸灰底色；侧栏等比 **1.25 倍**并跟随滚动）。**两轮真人验收反馈已修完**：首页看板拖拽排序恢复（根因是每个分区各包一层 `DndContext`、分区之间互不可见；现由 `BoardDndProvider` 罩住整个看板，跨分区拖拽一并可用），右栏加 240 px 最小宽度；D5 拆分三处缺陷（归并选中不回填标题、拆分只能增不能删后继、拆到 1 个后继抛客户端 schema 原始报错）已修并补回归用例；拆空原条会让它从信息库消失、留在其上的用户状态够不着，现补 `StoryDetail.story.splitFrom` 回链（无 migration，复用 `StoryReplacement` 反向关系）并在拆空前确认。逐轮证据见其 walkthrough 与五册归档，勘误见 [frontend-redesign-v1](../../proposals/frontend-redesign-v1.md)。

- **真人验收**：Task 35 延后的 3 条关键任务与第一轮反馈 A–F 已由维护者 2026-10-05 验收通过（D4/D5/D6 无问题）。
- **验收债**：切片 C/D/E 的专属 e2e 已补齐（`2257480` 新增 `e2e/browser/object-detail-pages.spec.ts`）；拖拽排序也已补真实指针用例。
- **合并**：`9fccfcb`（125 文件，+6648/−1832）＋ `2257480` 已 `--no-ff` 合并为 `710c2b1` 并推送 `origin/master`（2026-10-05）。分支与 worktree 尚未清理。
- **窄档取舍**：右栏 240 px 下限生效时整组略超视口 80%（维护者选定）；首屏 JS 余量约 7.7 KB（门禁 328.1 KB，实测 320.4 KB）。
