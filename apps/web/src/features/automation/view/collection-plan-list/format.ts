import type { CollectionPlanSnapshot, ConnectionInstance } from "@cosmos/contracts";

/** 稳定的中文运行时间；解析失败按“尚未运行”处理。 */
export function formatLastRun(value: string | null): string {
    if (!value) {
        return "尚未运行";
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return "尚未运行";
    }
    const hours = String(date.getHours()).padStart(2, "0");
    const minutes = String(date.getMinutes()).padStart(2, "0");
    return `上次运行 ${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${hours}:${minutes}`;
}

/**
 * 定时语义一行话：看板读者据此知道该计划何时被 Worker 自动抓取。
 * 表单入口只允许整数分钟，秒/小时/天分支覆盖 API 直接创建的非整分钟配置。
 */
export function scheduleLine(plan: CollectionPlanSnapshot): string {
    const interval = plan.scheduleIntervalMs ?? null;
    if (!plan.enabled) {
        return interval ? "已停用，定时抓取暂停" : "已停用";
    }
    if (!interval) {
        return "未配置定时，仅手动录入";
    }
    return `每 ${formatInterval(interval)}自动抓取`;
}

export function formatInterval(intervalMs: number): string {
    if (intervalMs % 86_400_000 === 0) {
        return `${intervalMs / 86_400_000} 天`;
    }
    if (intervalMs % 3_600_000 === 0) {
        return `${intervalMs / 3_600_000} 小时`;
    }
    if (intervalMs % 60_000 === 0) {
        return `${intervalMs / 60_000} 分钟`;
    }
    return `${Math.round(intervalMs / 1000)} 秒`;
}

export const UNBOUND_GROUP_KEY = "__unbound__";

/**
 * 按连接分组（AUT-010）：同一个连接下的多个计划要能一眼看全，各自带自己的频率与
 * 最近一次失败。没有连接的计划归到「未绑定连接」组——它们仍然可采集，只是不需要凭证。
 */
export function groupPlans(
    plans: readonly CollectionPlanSnapshot[],
    connections: readonly ConnectionInstance[],
): readonly { key: string; label: string; plans: readonly CollectionPlanSnapshot[] }[] {
    const nameOf = new Map(connections.map((connection) => [connection.id, connection.name]));
    const groups = new Map<string, CollectionPlanSnapshot[]>();
    for (const plan of plans) {
        const key = plan.connectionId ?? UNBOUND_GROUP_KEY;
        const bucket = groups.get(key);
        if (bucket) {
            bucket.push(plan);
        } else {
            groups.set(key, [plan]);
        }
    }
    // 有连接的组按名称排在前面，未绑定组固定压尾：产品面关心的是「哪个账号下有哪几路采集」。
    return [...groups.entries()]
        .map(([key, grouped]) => ({
            key,
            label: key === UNBOUND_GROUP_KEY
                ? "未绑定连接"
                : nameOf.get(key) ?? `连接 ${key}`,
            plans: grouped,
        }))
        .sort((left, right) => {
            if (left.key === UNBOUND_GROUP_KEY) return 1;
            if (right.key === UNBOUND_GROUP_KEY) return -1;
            return left.label.localeCompare(right.label, "zh-Hans-CN");
        });
}

/** 采集计划看板：按连接分组，每行解释启用状态、定时计划、媒体预算、最近运行与错误。 */

export function entryAddress(entryPath: string): string {
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    return `${origin}${entryPath}`;
}

export function webhookCallExample(entryPath: string, credential: string): string {
    return `curl -X POST ${entryAddress(entryPath)} -H "x-cosmos-credential: ${credential}" -H "x-cosmos-event-id: <事件 id>"`;
}

export function formatBytes(value: number): string {
    if (value >= 1024 * 1024) {
        return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (value >= 1024) {
        return `${Math.max(1, Math.round(value / 1024))} KB`;
    }
    return `${value} B`;
}
