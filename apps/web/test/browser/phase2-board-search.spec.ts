import { expect, test, type Locator } from "@playwright/test";
import { randomUUID } from "node:crypto";

import { latestToast } from "../support/lab";
import {
    collectConsoleErrors,
    enterBoardEditing,
    ingestFeed,
} from "../support/story-flow";

test("gives each feed block its own stream and keeps an unbound one on the latest content", async ({ page }) => {
    test.setTimeout(300_000);
    const consoleErrors = collectConsoleErrors(page);

    const sourceName = await ingestFeed(page, "阅读流区块来源");

    // 造一个匹配不到任何内容的视图：条件是服务端存的，不是页面内存里的一份回显。
    const emptyKeyword = `绝不匹配-${randomUUID().slice(0, 8)}`;
    const viewName = `空视图-${randomUUID().slice(0, 6)}`;
    await page.goto("/library");
    await expect(page.locator('section[aria-label="阅读流"]')).toBeVisible();
    await page.getByLabel("搜索已保存内容").fill(emptyKeyword);
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await page.getByLabel("视图名称").fill(viewName);
    await page.getByRole("button", { name: "保存当前条件" }).click();
    await expect(page.getByText(`已保存视图「${viewName}」。`)).toBeVisible();

    /*
     * 在自己的分区里加两个阅读流区块：一个不绑定，一个绑定这个空视图。
     * 用独立分区而不是默认的「信息流」——同一栈里别的 spec 也会往默认看板加区块，
     * 断言只数自己这两个，不受它们影响。
     */
    await enterBoardEditing(page);
    const sectionTitle = `阅读流验收-${randomUUID().slice(0, 6)}`;
    await page.getByLabel("新分区标题").fill(sectionTitle);
    await page.getByRole("button", { name: "添加分区", exact: true }).click();
    const section = page.getByRole("region", { name: sectionTitle });
    await expect(section).toBeVisible();
    await section.getByLabel("新增区块类型").selectOption("feed");
    await section.getByRole("button", { name: "添加区块", exact: true }).click();
    await section.getByLabel("新增区块类型").selectOption("feed");
    await section.getByLabel("新增区块绑定视图").selectOption({ label: viewName });
    await section.getByRole("button", { name: "添加区块", exact: true }).click();
    await expect(section.locator('[data-block-type="feed"]')).toHaveCount(2);
    await page.getByRole("button", { name: "完成编辑", exact: true }).click();

    // 两个阅读流区块各自取数：未绑定的按最新内容，绑定的按视图取数（该视图为空）。
    const blocks = page.getByRole("region", { name: sectionTitle }).locator('[data-block-type="feed"]');
    await expect(blocks).toHaveCount(2);
    // 看板区块渲染成 listitem/button（页面级阅读流才是 article），断言按它的真实标记写。
    await expect(blocks.nth(0).locator("li").first()).toBeVisible();
    await expect(blocks.nth(0)).toContainText(sourceName);
    await expect(blocks.nth(0)).not.toContainText(`视图「${viewName}」没有匹配的内容。`);
    await expect(blocks.nth(1)).toContainText(`视图「${viewName}」没有匹配的内容。`);

    // 页面级检索在 /library，与看板区块各走各的取数：那边搜不到，这边区块照旧。
    await page.goto("/library");
    await page.getByLabel("搜索已保存内容").fill(emptyKeyword);
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(page.locator('section[aria-label="阅读流"]').locator("article")).toHaveCount(0);
    await page.goto("/");
    await expect(
        page.getByRole("region", { name: sectionTitle }).locator('[data-block-type="feed"]').nth(0),
    ).toContainText(sourceName);

    expect(consoleErrors).toEqual([]);
});

test("searches a term carrying FTS5 syntax characters without failing", async ({ page }) => {
    test.setTimeout(120_000);
    const consoleErrors = collectConsoleErrors(page);

    // 检索工作台在 /library（同一个 FeedBrowser）。
    await page.goto("/library");
    const feedList = page.locator('section[aria-label="阅读流"]');
    await expect(feedList).toBeVisible();

    // 直接打接口：`-` 在 FTS5 的 MATCH 里是 NOT 运算符，修复前这类输入会变成
    // 语法错误并让整个请求 500。
    const direct = await page.evaluate(async () => {
        const response = await fetch(`/api/v1/search?text=${encodeURIComponent("state-of-the-art")}&limit=5`);
        const body = await response.json() as { items?: unknown[] };
        return { status: response.status, isArray: Array.isArray(body.items) };
    });
    expect(direct.status).toBe(200);
    expect(direct.isArray).toBe(true);

    // UI 路径同样不能再报错：搜索框填一个带连字符的词并提交。
    await page.getByLabel("搜索已保存内容").fill("state-of-the-art");
    await page.getByRole("button", { name: "搜索", exact: true }).click();
    await expect(await latestToast(page)).toHaveText(/搜索到 \d+ 条结果。/);
    // 没有错误横幅。限定在 main 内：Next 的路由播报器本身就是一个常驻的
    // `role="alert"`（在 main 之外），不限定会把「页面永远有一个 alert」当成本用例的失败。
    await expect(page.locator('main [role="alert"]')).toHaveCount(0);
    // 搜索结果区正常渲染（空结果也只是空列表，不是错误状态）。
    await expect(feedList.locator("article")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
});

/**
 * 拖动按钮必须指向预期的那个区块；不匹配说明定位器或页面结构不是假设的样子。
 */
async function assertHandleBlock(
    handle: Locator,
    expectedBlockId: string,
): Promise<void> {
    const owner = await handle.evaluate(
        (element) => element.closest("[data-block-id]")?.getAttribute("data-block-id") ?? null,
    );
    expect(owner).toBe(expectedBlockId);
}

test("moves a block to the slot right below its drop target", async ({ page }) => {
    test.setTimeout(300_000);
    const consoleErrors = collectConsoleErrors(page);

    // 首页看板编辑没有随重做搬家：它仍在 `/`（ADR-0029 决策 3）。
    await enterBoardEditing(page);
    await expect(page.getByRole("button", { name: "完成编辑" })).toBeVisible();

    const blockIds = (section: Locator) =>
        section.evaluate((element) =>
            [...element.querySelectorAll("[data-block-id]")].map((block) =>
                block.getAttribute("data-block-id"),
            ),
        );

    // 独立分区 + 四个小区块：顺序断言不受其它 spec 留在看板上的区块影响。
    const sectionTitle = `拖拽验收-${randomUUID().slice(0, 6)}`;
    await page.getByLabel("新分区标题").fill(sectionTitle);
    await page.getByRole("button", { name: "添加分区" }).click();
    const section = page.getByRole("region", { name: sectionTitle });
    await expect(section).toBeVisible();
    for (let index = 0; index < 4; index += 1) {
        await section.getByLabel("新增区块类型").selectOption("collection");
        await section.getByRole("button", { name: "添加区块" }).click();
        await expect(section.locator('[data-block-type="collection"]')).toHaveCount(index + 1);
    }
    const [first, second, third, fourth] = await blockIds(section);
    expect(await blockIds(section)).toEqual([first, second, third, fourth]);
    const sectionId = await section
        .locator(`[data-block-id="${first}"]`)
        .evaluate(
            (element) =>
                element.closest("[data-section-id]")?.getAttribute("data-section-id") ?? null,
        );
    expect(sectionId, "拖动区块必须能找到它所属的分区").not.toBeNull();

    // 每个区块都有独立拖动入口，且指向它自己（与上移/下移按钮并存）。
    for (const blockId of [first, second]) {
        await assertHandleBlock(
            page.locator(`[data-block-id="${blockId}"] button[aria-label^="拖动排序"]`),
            blockId!,
        );
    }

    // 真实指针拖拽：把 A 拖到 C 上应落在 C 的位置。
    // `resolveDropTarget`（board-drag.test.ts 钉住：拖到哪个区块就用它在分区内的下标）
    // 对该场景算出 position=2；这里确认真实服务端在该 position 上得到 [B, C, A, D]。
    // 旧口径把「全量下标」当 position 用，会得到 [B, C, D, A]。
    // 这一段曾经是直接 `fetch(.../moves)` 冒充拖拽，于是拖拽真正坏掉时门禁依然是绿的。
    const source = section.locator(`[data-block-id="${first}"]`);
    const target = section.locator(`[data-block-id="${third}"]`);
    // 拖动把手在区块底部（编辑器行与内容之后）；按在区块顶部只是点到编辑器空白处，
    // 拖拽根本不会激活。
    // 先滚到分区顶部：新分区加在页面末尾，拖动期间 dnd-kit 会自动滚动，事先量好的
    // 坐标会失效，落点就飘到别的区块上。
    await section.scrollIntoViewIfNeeded();
    const dragStartOrder = ((await blockIds(section)) ?? []) as string[];
    const handleBox = (await source.locator('button[aria-label^="拖动排序"]').boundingBox())!;
    const targetBox = (await target.boundingBox())!;
    const moves = page.waitForRequest(
        (request) =>
            request.method() === "POST" && /\/board-blocks\/[^/]+\/moves$/.test(request.url()),
    );
    const grabX = handleBox.x + handleBox.width / 2;
    const grabY = handleBox.y + handleBox.height / 2;
    const destinationY = targetBox.y + targetBox.height / 2;
    await page.mouse.move(grabX, grabY);
    await page.mouse.down();
    // 先纵向挪出 PointerSensor 的 4px 激活阈值，再横移到目标块的纵向中线上。
    await page.mouse.move(grabX + 5, grabY + 20, { steps: 5 });
    await page.mouse.move(grabX + 5, destinationY, { steps: 20 });
    // 落点是 dnd-kit 的 `over`，不是我们量出来的坐标；拖动结束时它写在被拖区块上。
    await page.mouse.up();
    const moveRequest = await moves;
    const overId = await source.getAttribute("data-drop-target");
    // `resolveDropTarget` 的 position 是目标区块在**拖动前**分区里的下标（服务端先摘掉
    // 被拖区块再按这个下标插入），所以这里用拖动前记录的顺序算期望值。
    const overIndex = dragStartOrder.indexOf(overId ?? "\u0000");
    expect(overIndex, `over=${overId} 必须落在分区内的某个区块上`).toBeGreaterThanOrEqual(0);
    expect(overId).not.toBe(first);
    expect(moveRequest.postDataJSON()).toEqual({ sectionId: sectionId!, position: overIndex });

    const reordered = (await blockIds(section)) ?? [];
    const withoutDragged = dragStartOrder.filter((id) => id !== first);
    withoutDragged.splice(overIndex, 0, first!);
    expect(reordered).toEqual(withoutDragged);

    // 界面读的是同一份服务端配置：刷新后顺序保持不变。
    await page.reload();
    await page.getByRole("button", { name: "编辑看板" }).click();
    await expect
        .poll(() => blockIds(page.getByRole("region", { name: sectionTitle })))
        .toEqual(withoutDragged);

    // 拖拽不是唯一排序路径：上移/下移按钮仍然保留可用（按钮路径不移除）。
    await expect(
        page
            .getByRole("region", { name: sectionTitle })
            .locator('[data-block-type="collection"]')
            .last()
            .getByRole("button", { name: /^上移区块/ }),
    ).toBeEnabled();

    expect(consoleErrors).toEqual([]);
});

