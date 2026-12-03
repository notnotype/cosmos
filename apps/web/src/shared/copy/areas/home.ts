/**
 * 首页看板文案：看板切换与新建看板。
 *
 * 「采集计划」是 `Source` 计划的产品名（术语表：不叫「来源健康」）；看板区块的 `type` 键仍叫
 * `source-health`（已持久化，改名要迁移），只有标签在 `board-view/shared.ts`。
 * 来源与计划的**创建**入口不在首页——只在 `/automation`（ADR-0029 决策 1）。
 */
export const home = {
    boardLabel: "看板",
    switchBoard: "切换看板",
    editBoard: "编辑看板",
    finishEditing: "完成编辑",
    newBoardName: "新看板名称",
    createBoard: "新建看板",
    blocks: {
        artifactListLabel: "深入阅读报告",
        artifactListLoading: "正在读取深入阅读报告…",
        artifactListError: "深入阅读报告读取失败。",
        artifactListEmpty: "还没有深入阅读报告；在任意 Story 阅读页点击「生成深入阅读」后会出现在这里。",
        artifactListGenerating: "生成中",
        artifactListVersion: (revision: number) => `v${revision}`,
        workspaceListLabel: "工作区",
        workspaceListLoading: "正在读取工作区…",
        workspaceListError: "工作区读取失败。",
        workspaceListEmpty: "还没有工作区；在左侧「工作区」页新建后会出现在这里。",
        workspaceListGenerating: "生成中",
        workspaceListVersion: (revision: number) => `v${revision}`,
        feedReadStatusLabel: "阅读状态筛选",
        feedReadStatusDefault: "默认（沿用视图或不限）",
    },
    spotlight: {
        artifactBadge: "报告",
        workspaceBadge: "工作区",
    },
} as const;
