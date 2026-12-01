/**
 * 自动化页（`/automation`）文案：来源表单入口与三个分区的锚点标题。
 * 表单本体与计划列表的文案属组件级批次，见 Task 35 的 Follow-ups。
 */
export const automation = {
    title: "自动化",
    description: "来源、采集计划、账号与运行记录",
    checkService: "检查服务",
    newSource: "新建来源",
    closeForm: "关闭表单",
    source: {
        dialogTitle: "新建来源",
        dialogDescription: "配置来源、抓取频率与可选账号；保存后会生成一个停用的采集计划。",
        cancel: "取消",
    },
    plans: "采集计划",
    connections: "账号",
    runHistory: "运行记录",
    /** 账号区（Task 37）：创建入口从常驻内联表单改成按钮 + 模态框。 */
    connection: {
        newButton: "新建账号",
        dialogTitle: "新建账号",
        dialogDescription:
            "账号保存的是登录凭据的引用，不是凭据本身。适配器配置与授权范围是可选的补充说明。",
        modelConnectorUnsupported: "模型不再使用账号配置，请到设置页选择默认模型。",
        submit: "保存账号",
        cancel: "取消",
        empty: "尚未创建账号；接入认证类平台前无需配置。",
    },
    knowledgePolicy: {
        buttonLabel: (name: string) => `自动理解 ${name}`,
        formLabel: (name: string) => `自动理解策略 ${name}`,
        summaryLabel: "自动理解：",
        off: "已关闭（仅手动触发）",
        summaryOn: (taskLabel: string, maxStories: number, includeRevised: boolean) =>
            `已开启 · ${taskLabel} · 每次最多 ${maxStories} 篇${includeRevised ? "（含修订）" : ""}`,
        description:
            "采集入库后自动调用默认模型生成待审建议，结果进入整理队列供审核，绝不自动覆盖人工编辑；未配置默认模型时自动跳过，不影响采集。",
        enabledLabel: "采集入库后自动生成待审建议",
        taskLabel: "生成任务",
        maxStoriesLabel: "单次采集最多生成篇数（1–20）",
        includeRevisedLabel: "来源内容修订时也自动生成建议",
        save: "保存策略",
        cancel: "取消",
        saveFailed: "保存自动理解策略失败。",
        invalidMaxStories: "单次最多生成篇数必须是 1 到 20 之间的整数。",
        tasks: {
            "story.summarize": "自动摘要与关键事实",
            "story.extract-relations": "提取条目关系",
            "story.review-content-quality": "检查内容质量",
        },
    },
} as const;
