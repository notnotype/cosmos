import { expect, type Page } from "@playwright/test";

/**
 * Phase 2 组织能力的浏览器回归证据（Task 35 切片 3e 按新 IA 重写）。
 *
 * 旧套件把「录入 → 读 → 编辑」都做在首页单页 + Story 抽屉上。切片 3 把它们拆成三个
 * 位置：`/automation` 配置与录入、`/library` 浏览与检索、`/stories/:id` 读与写；创建
 * 动作按 ADR-0029 决策 1 去对象页（`/topics`、`/entities`、`/organize`），关联动作留在
 * Story 页。这条套件守的是「搬迁前后同一操作的数据与领域事件一致」：断言仍然读服务端
 * 真相，只换导航与选择器。
 *
 * 数据限定：同一栈会话内数据库跨 spec/重试持久化，fixture 的三条标题在所有来源之间
 * 重复，所以每条断言都连本用例生成的来源名/标签名/视图名一起限定，不写「Feed 是空的」
 * 这类全局假设。
 */

export type StoryReadBody = {
    story: {
        id: string;
        kind: string;
        subtype: string | null;
        revisionId: string;
        title: string;
        status: "active" | "split";
        replacedBy: Array<{ storyId: string; title: string; kind: string }>;
    };
    entry: unknown;
    entries: Array<{ id: string }>;
    entities: Array<{ entityId: string; name: string }>;
    topics: Array<{ topicId: string; title: string; role: string }>;
    labels: Array<{ id: string; name: string }>;
    favorited: boolean;
    evidence: Array<{ entryId: string; relationType: string }>;
};

/** 服务端真相。写命令之后用它断言落库结果，而不是只看界面回显。 */
export async function readStory(page: Page, storyId: string): Promise<StoryReadBody> {
    const response = await page.request.get(`/api/v1/stories/${encodeURIComponent(storyId)}`);
    expect(response.ok(), `读取 Story 失败（HTTP ${response.status()}）`).toBe(true);
    return await response.json() as StoryReadBody;
}

/** 按名字取对象 id；名字由本用例生成，不会与别的 spec 留下的数据撞车。 */
export async function idOf(page: Page, url: string, name: string): Promise<string> {
    const response = await page.request.get(url);
    expect(response.ok(), `读取 ${url} 失败（HTTP ${response.status()}）`).toBe(true);
    const body = await response.json() as {
        items?: Array<{ id: string; name?: string; title?: string }>;
    };
    const match = (body.items ?? []).find((item) => (item.name ?? item.title) === name);
    if (match === undefined) {
        throw new Error(`列表里没有「${name}」：${url}`);
    }
    return match.id;
}

/** 条目所属的 Story；用于从「证据条目」回到它所在的 Story。 */
export async function storyIdOfEntry(page: Page, entryId: string): Promise<string | null> {
    const response = await page.request.get("/api/v1/entries?limit=100");
    expect(response.ok()).toBe(true);
    const body = await response.json() as {
        items: Array<{ id: string; storyId: string | null }>;
    };
    return body.items.find((item) => item.id === entryId)?.storyId ?? null;
}

/**
 * 把已有标签挂到 Story 上。
 *
 * 阅读页**从不读取标签目录**（`story-reading.tsx` 只有 openStory / loadEntities /
 * loadTopics / listStorySubtypes，没有 loadLabels），所以 `StoryOrganizationSection`
 * 拿到的 `labelOptions` 恒为空，「选择要添加的标签」下拉与「添加」按钮从不渲染——
 * 新 IA 里没有从 UI 给 Story 打标签的入口（见交付报告的产品缺口）。这里用服务端命令
 * 完成挂载，好让标签相关的领域断言（按标签检索、相关内容、迁移）仍然跑在真实数据上。
 */
export async function assignLabel(page: Page, labelId: string, storyId: string): Promise<void> {
    const response = await page.request.post("/api/v1/label-assignments", {
        data: { labelId, targetType: "story", targetId: storyId },
    });
    expect(response.status(), "挂标签").toBe(201);
}

/** 在 `/organize?tab=labels` 建标签（创建动作在对象页），返回它的 id。 */
export async function createLabel(page: Page, labelName: string): Promise<string> {
    await page.goto("/organize?tab=labels");
    await page.getByLabel("新标签名称").fill(labelName);
    await page.getByRole("button", { name: "新建标签", exact: true }).click();
    await expect(page.getByText(`已创建标签「${labelName}」`)).toBeVisible();
    return idOf(page, "/api/v1/labels", labelName);
}

/**
 * 迁移一次之后的落定断言。
 *
 * 用服务端状态而不是界面的勾选态：阅读页的挂载 effect 依赖未记忆化的 `openStory`，每次
 * 渲染都重跑并重新拉取 URL 上那条 Story（实测 3 秒内 349 次请求），迁移提交后的重读会被
 * 这条自激循环挤在后面，勾选态可能长时间停在提交前的样子（2026-10-01 实测：POST 已 201、
 * 服务端已迁移，界面仍是「即将迁移」）。所以迁移的领域结果按落库状态轮询，界面只保留
 * 「已迁移 N 项标记。」这条命令回执。
 */
export function userStateText(state: {
    shell: { favorited: boolean; labels: string[] };
    successor: { favorited: boolean; labels: string[] };
}): string {
    const side = (value: { favorited: boolean; labels: string[] }): string =>
        `${value.favorited ? "★" : "-"}${value.labels.join("+")}`;
    return `壳:${side(state.shell)}|后继:${side(state.successor)}`;
}

