import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { latestToast } from "../support/lab";
import {
    collectConsoleErrors,
    expandEditSurface,
    ingestFeed,
    openStory,
    waitForStoryIds,
} from "../support/story-flow";
import {
    assignLabel,
    createLabel,
    idOf,
    readStory,
} from "../support/phase2-organization-helpers";

test("classifies a Story with a managed subtype and rejects an unregistered value", async ({ page }) => {
    test.setTimeout(300_000);
    const consoleErrors = collectConsoleErrors(page);

    const sourceName = await ingestFeed(page, "subtype 验收来源");
    const storyId = (await waitForStoryIds(page, sourceName, 1))[0]!;

    await openStory(page, storyId);
    const originalTitle = (await page.locator("[data-story-id]").innerText()).trim();
    const editSection = await expandEditSurface(page);

    // 受管理目录只注册 media.*，所以先把 Story 类型改成媒体才能选到注册项。
    await editSection.getByLabel("Story 类型").selectOption("media");
    await editSection.getByLabel("Story 子类型").selectOption("media.comic");
    await editSection.getByRole("button", { name: "保存修改", exact: true }).click();

    // 阅读页徽章是这次写入的完成信号：提交是异步的，先读服务端会读到写之前的中间态
    // （2026-10-01 实测）。旧套件用 `[data-story-subtype]` 的文本等同一件事，该锚点随
    // 抽屉一起删除，改成等卡片头部的 subtype 徽章。
    await expect(page.locator("article").first()).toContainText("media.comic");
    const saved = await readStory(page, storyId);
    expect(saved.story).toMatchObject({
        kind: "media",
        subtype: "media.comic",
        title: originalTitle,
    });

    // 未注册值被服务端拒绝，Story 保持上一次保存的状态。
    const rejection = await page.evaluate(async (id) => {
        const detail = await (await fetch(`/api/v1/stories/${encodeURIComponent(id)}`)).json() as {
            story: { revisionId: string };
        };
        const response = await fetch(`/api/v1/stories/${encodeURIComponent(id)}/revisions`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                baseRevisionId: detail.story.revisionId,
                title: "不应保存的标题",
                kind: "media",
                subtype: "media.unknown",
            }),
        });
        return {
            status: response.status,
            body: await response.json() as { code: string },
        };
    }, storyId);
    expect(rejection.status).toBe(400);
    expect(rejection.body.code).toBe("validation_failed");

    const stored = await readStory(page, storyId);
    expect(stored.story).toMatchObject({
        kind: "media",
        subtype: "media.comic",
        title: originalTitle,
    });

    // 上面的 API 调用是故意构造的 400；浏览器会把它记为一条资源加载错误。
    expect(consoleErrors.filter((text) => !text.includes("status of 400"))).toEqual([]);
});

test("organizes a Story with Topic, Entity, favorite, collection, and annotation", async ({ page }) => {
    test.setTimeout(300_000);
    const consoleErrors = collectConsoleErrors(page);

    const sourceName = await ingestFeed(page, "用户组织验收来源");
    const storyId = (await waitForStoryIds(page, sourceName, 1))[0]!;

    /*
     * 创建在对象页（ADR-0029 决策 1）：话题在 /topics、Entity 在 /entities、
     * 标签与收藏夹在 /organize。四个对象必须**先建好再打开 Story**——阅读页只在挂载时
     * 读一次话题与实体目录。
     */
    const topicTitle = `验收话题-${randomUUID().slice(0, 6)}`;
    await page.goto("/topics");
    await page.getByLabel("新话题标题").fill(topicTitle);
    await page.getByLabel("关注目的").fill("验证 Phase 2 组织能力");
    await page.getByRole("button", { name: "新建话题", exact: true }).click();
    await expect(page.getByText(`已创建话题「${topicTitle}」。`)).toBeVisible();

    const entityName = `验收实体-${randomUUID().slice(0, 6)}`;
    await page.goto("/entities");
    await page.getByLabel("新 Entity 名称").fill(entityName);
    await page.getByLabel("Entity 类型").selectOption("organization");
    await page.getByRole("button", { name: "新建 Entity", exact: true }).click();
    await expect(page.getByText(`已创建 Entity「${entityName}」。`)).toBeVisible();

    const collectionName = `验收收藏夹-${randomUUID().slice(0, 6)}`;
    await page.goto("/organize?tab=collections");
    await page.getByLabel("新收藏夹名称").fill(collectionName);
    await page.getByRole("button", { name: "新建收藏夹", exact: true }).click();
    await expect(page.getByText(`已创建收藏夹「${collectionName}」`)).toBeVisible();
    const collectionId = await idOf(page, "/api/v1/collections", collectionName);

    /*
     * 改名与改描述就地做（ADR-0029 决策 1：对象页负责对象的字段）。这条同时锁住
     * 「展开区里的小表单用的是当前展开项」——草稿进 handler 而不是直接读组件状态。
     */
    const renamedCollection = `${collectionName}-改名`;
    await page.getByRole("button", { name: collectionName, exact: false }).first().click();
    await page.getByRole("button", { name: "改名或改描述", exact: true }).click();
    await page.getByLabel("收藏夹名称", { exact: true }).fill(renamedCollection);
    await page.getByLabel("收藏夹描述（可留空）", { exact: true }).fill("按验收目的分组");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText(`已保存收藏夹「${renamedCollection}」`)).toBeVisible();
    const renamed = await (await page.request.get(
        `/api/v1/collections/${encodeURIComponent(collectionId)}`,
    )).json() as { name: string; description: string | null };
    expect(renamed).toMatchObject({ name: renamedCollection, description: "按验收目的分组" });

    const labelName = `验收标签-${randomUUID().slice(0, 6)}`;
    const labelId = await createLabel(page, labelName);
    await assignLabel(page, labelId, storyId);

    // 回到 Story 页做关联：加入话题、关联 Entity、勾收藏夹、写批注、收藏。
    await openStory(page, storyId);
    const editSection = await expandEditSurface(page);

    await expect(editSection.getByLabel("选择 Topic")).toContainText(topicTitle);
    await editSection.getByLabel("选择 Topic").selectOption({ label: topicTitle });
    await editSection.getByRole("button", { name: "加入", exact: true }).click();
    await expect.poll(async () => {
        const detail = await readStory(page, storyId);
        return detail.topics.map((topic) => `${topic.title}:${topic.role}`).join(",");
    }, { timeout: 30_000 }).toBe(`${topicTitle}:core`);

    await editSection.getByLabel("选择 Entity").selectOption({ label: entityName });
    await editSection.getByRole("button", { name: "关联", exact: true }).click();
    const entityRow = editSection.locator('section[aria-label="关联实体"]');
    await expect(entityRow.getByText(entityName, { exact: true })).toBeVisible();

    // 标签在阅读页是只读回显（挂载走服务端命令，原因见 assignLabel）。
    await expect(editSection.getByText(labelName, { exact: true })).toBeVisible();

    const collectionCheckbox = editSection.getByTestId(`story-collection-${collectionId}`);
    // 受控 checkbox 的 DOM 状态由 React 回写，先点击再断言勾选态。
    await collectionCheckbox.click();
    await expect(collectionCheckbox).toBeChecked();
    const collection = await page.request.get(
        `/api/v1/collections/${encodeURIComponent(collectionId)}`,
    );
    const collectionBody = await collection.json() as { stories: Array<{ storyId: string }> };
    expect(collectionBody.stories.map((story) => story.storyId)).toContain(storyId);

    const annotationBody = `验收批注 ${randomUUID().slice(0, 6)}`;
    await editSection.getByPlaceholder("写下批注正文").fill(annotationBody);
    await editSection.getByRole("button", { name: "添加批注", exact: true }).click();
    await expect(editSection.getByText(annotationBody, { exact: true })).toBeVisible();

    // 收藏只有标题行那一个入口（2026-10-03 起收藏在「编辑与关联」标题行里，编辑面内恰好 1 个）。
    await expect(editSection.getByRole("button", { name: /收藏/u })).toHaveCount(1);
    await page.getByRole("button", { name: "收藏", exact: true }).click();
    await expect(page.getByRole("button", { name: "已收藏", exact: true })).toBeVisible();

    // 全部落库：重读 Story 与批注列表，确认不是页面内的临时回显。
    const organized = await readStory(page, storyId);
    expect(organized.favorited).toBe(true);
    expect(organized.labels.map((label) => label.name)).toContain(labelName);
    expect(organized.entities.map((entity) => entity.name)).toContain(entityName);
    expect(organized.topics.map((topic) => topic.title)).toContain(topicTitle);
    const annotations = await page.request.get(
        `/api/v1/annotations?targetType=story&targetId=${encodeURIComponent(storyId)}`,
    );
    const annotationList = await annotations.json() as { items: Array<{ body: string }> };
    expect(annotationList.items.map((item) => item.body)).toContain(annotationBody);

    expect(consoleErrors).toEqual([]);
});
