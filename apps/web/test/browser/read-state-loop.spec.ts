import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    savedViewListSchema,
    storyDetailSchema,
    userDataExportSchema,
} from "@cosmos/api-views";

import { toastScope } from "../support/lab";
import {
    collectConsoleErrors,
    enterBoardEditing,
    ingestFeed,
    openStory,
    waitForStoryIds,
} from "../support/story-flow";

/**
 * P1 ReadState 端到端闭环验收（REC-015 / LIB-005 / BRD-006 / LIB-008）：
 * 录入未读 → 信息库筛选与保存「待读队列」视图 → 打开阅读自动标已读 → 产生新 Revision 后自动呈「有更新」并再次同步 →
 * 阅读页手动标未读不反弹 → 本页全部标为已读 → 首页看板 Feed 区块筛选与 SSE 实时联动 → 用户数据导出含 `readStates`。
 */
test("read-state end-to-end loop spans library filters, auto/manual transitions, revision updates, board feed and export", async ({ page }) => {
    test.setTimeout(300_000);
    const consoleErrors = collectConsoleErrors(page);
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const suffix = randomUUID().slice(0, 8);
    const viewName = `待读队列-${suffix}`;
    const sectionTitle = `阅读状态看板-${suffix}`;
    let savedViewId: string | null = null;
    let createdSectionId: string | null = null;

    try {
        // 1. 注入隔离 RSS 来源并等待至少 2 条 Story 落库。
        const sourceName = await ingestFeed(page, "阅读状态闭环");
        const [story1Id, story2Id] = await waitForStoryIds(page, sourceName, 2);

        const fetchStoryDetail = async (id: string) => {
            const response = await page.request.get(`/api/v1/stories/${encodeURIComponent(id)}`);
            expect(response.ok(), `读取 Story 详情失败：${response.status()}`).toBe(true);
            return storyDetailSchema.parse(await response.json());
        };

        const story1Initial = await fetchStoryDetail(story1Id);
        const story2Initial = await fetchStoryDetail(story2Id);
        const story1Title = story1Initial.story.title;
        const story2Title = story2Initial.story.title;

        // 2. 打开 /library：初始均为「未读」，按「仅未读」筛选命中 2 条，再保存「待读队列」视图。
        await page.goto("/library");
        const feedList = page.locator('section[aria-label="阅读流"]');
        await expect(feedList).toBeVisible();

        const cardOf = (title: string) =>
            feedList.locator("article").filter({ hasText: sourceName }).filter({ hasText: title }).first();

        await expect(cardOf(story1Title)).toBeVisible({ timeout: 30_000 });
        await expect(cardOf(story2Title)).toBeVisible({ timeout: 30_000 });
        await expect(cardOf(story1Title).locator('[data-read-status="unread"]')).toHaveText("未读");
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");

        // 绑定本用例专属来源以隔离同栈其它 spec 留下的历史未读数据。
        const sourceSelect = page.getByLabel("搜索来源");
        await expect(sourceSelect.locator("option", { hasText: sourceName })).toHaveCount(1);
        await sourceSelect.selectOption({ label: sourceName });
        await page.getByLabel("阅读状态").selectOption("unread");
        await page.getByRole("button", { name: "搜索", exact: true }).click();

        await expect(page.getByText("阅读状态：仅未读", { exact: true })).toBeVisible();
        await expect(cardOf(story1Title).locator('[data-read-status="unread"]')).toHaveText("未读");
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");

        await page.getByLabel("阅读状态").selectOption("unread_or_updated");
        await page.getByRole("button", { name: "搜索", exact: true }).click();
        await expect(page.getByText("阅读状态：待读（未读与有更新）", { exact: true })).toBeVisible();

        await page.getByLabel("视图名称").fill(viewName);
        await page.getByRole("button", { name: "保存当前条件", exact: true }).click();
        await expect(page.getByRole("button", { name: viewName, exact: true })).toBeVisible();
        await expect(toastScope(page).getByText(`已保存视图「${viewName}」。`)).toBeVisible();

        const savedViewsResponse = await page.request.get("/api/v1/saved-views");
        expect(savedViewsResponse.ok()).toBe(true);
        savedViewId = savedViewListSchema
            .parse(await savedViewsResponse.json())
            .items.find((view) => view.name === viewName)?.id ?? null;

        // 3. 点开 Story 1 进入 /stories/[id]：自动标为「已读」；回到 /library 套用「待读队列」仅剩 Story 2。
        await cardOf(story1Title).getByRole("button", { name: "打开 Story", exact: true }).click();
        await page.waitForURL((url) => url.pathname === `/stories/${encodeURIComponent(story1Id)}` || url.pathname === `/stories/${story1Id}`);
        await expect(page.locator("[data-story-id]")).toHaveText(story1Title);

        const storyHeaderBadge = page.locator("article header [data-read-status]").first();
        await expect(storyHeaderBadge).toHaveAttribute("data-read-status", "read", { timeout: 15_000 });
        await expect(storyHeaderBadge).toHaveText("已读");

        await page.goto("/library");
        await expect(cardOf(story1Title).locator('[data-read-status="read"]')).toHaveText("已读");
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");

        await page.getByRole("button", { name: viewName, exact: true }).click();
        await expect(cardOf(story2Title)).toBeVisible();
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");
        await expect(cardOf(story1Title)).toHaveCount(0);

        // 4. 通过 API 为 Story 1 产生新 Revision：信息库自动变为「有更新」；重新打开 Story 1 提示更新并同步为新版本「已读」。
        const story1BeforeRevision = await fetchStoryDetail(story1Id);
        const updatedStory1Title = `${story1Title}（新版-${suffix}）`;
        const revisionResponse = await page.request.post(`/api/v1/stories/${encodeURIComponent(story1Id)}/revisions`, {
            data: {
                baseRevisionId: story1BeforeRevision.story.revisionId,
                title: updatedStory1Title,
                summary: `新版本摘要 ${suffix}`,
                kind: story1BeforeRevision.story.kind,
                subtype: story1BeforeRevision.story.subtype,
                timeRange: story1BeforeRevision.story.timeRange,
                keyFacts: story1BeforeRevision.story.keyFacts,
            },
        });
        expect(revisionResponse.ok(), `创建新 Revision 失败：${revisionResponse.status()}`).toBe(true);

        await page.goto("/library");
        await expect(cardOf(updatedStory1Title)).toBeVisible({ timeout: 20_000 });
        await expect(cardOf(updatedStory1Title).locator('[data-read-status="updated"]')).toHaveText("有更新");

        await expect(sourceSelect.locator("option", { hasText: sourceName })).toHaveCount(1);
        await sourceSelect.selectOption({ label: sourceName });
        await page.getByLabel("阅读状态").selectOption("updated");
        await page.getByRole("button", { name: "搜索", exact: true }).click();
        await expect(page.getByText("阅读状态：有更新", { exact: true })).toBeVisible();
        // search() 按 EntryRevision 投影标题，feed() 按 StoryRevision 投影标题，状态均跟随 Story 当前版本。
        await expect(cardOf(story1Title).locator('[data-read-status="updated"]')).toHaveText("有更新");
        await expect(cardOf(story2Title)).toHaveCount(0);

        await page.getByRole("button", { name: viewName, exact: true }).click();
        await expect(page.getByText("阅读状态：待读（未读与有更新）", { exact: true })).toBeVisible();
        await expect(cardOf(story1Title).locator('[data-read-status="updated"]')).toHaveText("有更新");
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");

        await cardOf(story1Title).getByRole("button", { name: "打开 Story", exact: true }).click();
        await expect(page.locator("[data-story-id]")).toHaveText(updatedStory1Title);
        const updatedHint = page.locator('[data-story-updated-since-hint="true"][role="status"]');
        await expect(updatedHint).toBeVisible({ timeout: 15_000 });
        await expect(updatedHint).toContainText("自上次阅读后内容有更新");
        await expect(storyHeaderBadge).toHaveAttribute("data-read-status", "read", { timeout: 15_000 });
        await expect(storyHeaderBadge).toHaveText("已读");

        const story1AfterUpdatedOpen = await fetchStoryDetail(story1Id);
        expect(story1AfterUpdatedOpen.readState?.status).toBe("read");
        expect(story1AfterUpdatedOpen.readState?.lastSeenRevisionId).toBe(story1AfterUpdatedOpen.story.revisionId);

        // 5. 在阅读页手动点击「标为未读」：退回「未读」且不反弹回「已读」。
        const toggleButton = page.getByTestId("story-toggle-read-state");
        await expect(toggleButton).toHaveText("标为未读");
        await toggleButton.click();

        await expect(storyHeaderBadge).toHaveAttribute("data-read-status", "unread");
        await expect(storyHeaderBadge).toHaveText("未读");
        await expect(toggleButton).toHaveText("标为已读");

        await page.waitForTimeout(800);
        await expect(storyHeaderBadge).toHaveAttribute("data-read-status", "unread");
        const story1AfterUnread = await fetchStoryDetail(story1Id);
        expect(story1AfterUnread.readState?.status).toBe("unread");
        expect(story1AfterUnread.readState?.lastSeenRevisionId).toBeNull();

        // 6. 回到 /library，无筛选条件下点击「本页全部标为已读」，再筛「仅未读」为 0 条。
        await page.goto("/library");
        await expect(cardOf(updatedStory1Title).locator('[data-read-status="unread"]')).toHaveText("未读");
        await expect(cardOf(story2Title).locator('[data-read-status="unread"]')).toHaveText("未读");

        await page.getByRole("button", { name: "本页全部标为已读", exact: true }).click();
        await expect(cardOf(updatedStory1Title).locator('[data-read-status="read"]')).toHaveText("已读");
        await expect(cardOf(story2Title).locator('[data-read-status="read"]')).toHaveText("已读");

        await expect(sourceSelect.locator("option", { hasText: sourceName })).toHaveCount(1);
        await sourceSelect.selectOption({ label: sourceName });
        await page.getByLabel("阅读状态").selectOption("unread");
        await page.getByRole("button", { name: "搜索", exact: true }).click();
        await expect(page.getByText("阅读状态：仅未读", { exact: true })).toBeVisible();
        await expect(feedList.locator("article")).toHaveCount(0);
        await expect(toastScope(page).getByText("搜索到 0 条结果。").last()).toBeVisible();

        // 7. 首页看板：编辑模式添加绑定「待读队列」且筛选「待读」的 feed 区块，验证空态及 SSE 实时标未读联动。
        await enterBoardEditing(page);
        await page.getByLabel("新分区标题").fill(sectionTitle);
        await page.getByRole("button", { name: "添加分区", exact: true }).click();

        const section = page.getByRole("region", { name: sectionTitle });
        await expect(section).toBeVisible();
        createdSectionId = await section.getAttribute("data-section-id");

        await section.getByLabel("新增区块类型").selectOption("feed");
        await expect(section.getByLabel("新增区块绑定视图").locator("option", { hasText: viewName })).toHaveCount(1);
        await section.getByLabel("新增区块绑定视图").selectOption({ label: viewName });
        await section.getByLabel("阅读状态筛选").last().selectOption("unread_or_updated");
        await section.getByRole("button", { name: "添加区块", exact: true }).click();
        await expect(section.locator('[data-block-type="feed"]')).toHaveCount(1);

        await page.getByRole("button", { name: "完成编辑", exact: true }).click();

        const feedBlock = section.locator('[data-block-type="feed"]').first();
        await expect(feedBlock).toContainText(`视图「${viewName}」没有匹配的内容。`);

        const markUnreadResponse = await page.request.post("/api/v1/read-states/removals", {
            data: { storyId: story1Id },
        });
        expect(markUnreadResponse.ok(), `API 标未读失败：${markUnreadResponse.status()}`).toBe(true);

        await expect(feedBlock).toContainText(story1Title, { timeout: 20_000 });
        await expect(feedBlock.locator('[data-read-status="unread"]')).toHaveText("未读");

        // 8. 验证用户数据导出包含 readStates 统计与明细。
        const story2Latest = await fetchStoryDetail(story2Id);
        const exportResponse = await page.request.get("/api/v1/exports/user-data");
        expect(exportResponse.ok(), `导出用户数据失败：${exportResponse.status()}`).toBe(true);
        const exported = userDataExportSchema.parse(await exportResponse.json());
        expect(exported.counts.readStates ?? 0).toBeGreaterThan(0);
        expect(exported.counts.readStates).toBe(exported.data.readStates?.length);

        const exportedStory2 = exported.data.readStates?.find((entry) => entry.storyId === story2Id);
        expect(exportedStory2).toBeDefined();
        expect(exportedStory2?.lastSeenRevisionId).toBe(story2Latest.story.revisionId);
        expect(exportedStory2?.lastSeenAt).toBeTruthy();

        // 确认 openStory 路由编码可用（作为回归守卫）。
        await openStory(page, story2Id);
        await expect(storyHeaderBadge).toHaveAttribute("data-read-status", "read");

        expect(pageErrors).toEqual([]);
        expect(consoleErrors).toEqual([]);
    } finally {
        if (createdSectionId) {
            await page.request.post(`/api/v1/board-sections/${encodeURIComponent(createdSectionId)}/removals`).catch(() => undefined);
        }
        if (savedViewId) {
            await page.request.post(`/api/v1/saved-views/${encodeURIComponent(savedViewId)}/removals`).catch(() => undefined);
        }
    }
});
