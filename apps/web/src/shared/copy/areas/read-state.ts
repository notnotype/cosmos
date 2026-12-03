/**
 * 阅读状态（ReadState）集中文案。
 *
 * 严格使用面向用户的自然中文词汇，不包含内部实现术语。
 */
export const readState = {
    statuses: {
        unread: "未读",
        updated: "有更新",
        read: "已读",
    },
    filters: {
        all: "全部状态",
        unread_or_updated: "待读（未读与有更新）",
        unread: "仅未读",
        updated: "有更新",
        read: "已读",
    },
    filterLabel: "阅读状态",
    filterChip: (label: string) => `阅读状态：${label}`,
    actions: {
        markRead: "标为已读",
        markCurrentRead: "标为最新已读",
        markUnread: "标为未读",
        markPageRead: "本页全部标为已读",
        marking: "处理中…",
    },
    updatedSinceHint: "自上次阅读后内容有更新，已同步当前版本为已读。",
    migrationLabel: "阅读状态（已读记录）",
    migrationSummary: "阅读状态 1",
} as const;
