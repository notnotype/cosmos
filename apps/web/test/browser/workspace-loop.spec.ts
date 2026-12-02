import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    boardDetailSchema,
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    spotlightPlacementSchema,
    systemConfigDtoSchema,
} from "@cosmos/api-views";
import {
    expandEditSurface,
    ingestFeed,
    openStory,
    waitForStoryIds,
} from "../support/story-flow";

test("workspace loop spans creation, bindings, interaction state, synthesis, failure preservation, spotlight and board block", async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
    });
    page.on("requestfailed", (request) => {
        const reason = request.failure()?.errorText ?? "";
        if (reason === "net::ERR_ABORTED" && request.url().includes("_rsc=")) return;
        errors.push(`${request.method()} ${request.url()} (${reason})`);
    });

    const origin = `http://127.0.0.1:${process.env.COSMOS_E2E_WEB_PORT ?? "4173"}`;
    const headers = () => ({ origin, "idempotency-key": randomUUID() });
    const previous = systemConfigDtoSchema.parse(await (await page.request.get("/api/v1/system/config")).json());

    let providerId: string | null = null;
    let providerVersion: number | null = null;
    let workingModelId: string | null = null;
    let workingModelVersion: number | null = null;
    let failingModelId: string | null = null;
    let failingModelVersion: number | null = null;
    let workspaceId: string | null = null;
    let createdBlockId: string | null = null;
    let pinnedPlacementId: string | null = null;

    try {
        const suffix = randomUUID().slice(0, 8);
        const source = await ingestFeed(page, "Workspace loop E2E");
        const [story1Id, story2Id] = await waitForStoryIds(page, source, 2);

        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: `Synthetic Workspace Provider ${suffix}`,
                api: "openai-completions",
                baseUrl: "https://story-agent.e2e.invalid/v1",
                apiKey: "e2e-synthetic-key",
            },
        });
        expect(providerResponse.status()).toBe(201);
        const provider = modelProviderSnapshotSchema.parse(await providerResponse.json());
        providerId = provider.id;
        providerVersion = provider.version;

        const createModel = async (upstreamModel: string, label: string) => {
            const response = await page.request.post(`/api/v1/model-providers/${provider.id}/models`, {
                headers: headers(),
                data: {
                    modelId: upstreamModel,
                    name: label,
                    contextWindow: 4096,
                    maxOutputTokens: 512,
                    inputPricePerMillion: 1,
                    outputPricePerMillion: 2,
                    cacheWritePricePerMillion: 0,
                    cacheReadPricePerMillion: 0,
                    currency: "USD",
                },
            });
            expect(response.status()).toBe(201);
            return configuredModelSnapshotSchema.parse(await response.json());
        };

        const workingModel = await createModel("synthetic-workspace", `Synthetic Workspace Model ${suffix}`);
        workingModelId = workingModel.id;
        workingModelVersion = workingModel.version;

        const failingModel = await createModel("synthetic-workspace-fail", `Synthetic Workspace Fail ${suffix}`);
        failingModelId = failingModel.id;
        failingModelVersion = failingModel.version;

        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: workingModel.id } })).status()).toBe(200);

        // 1. Create a Topic containing Story 1 and give Story 2 a unique title for deterministic binding search.
        const topicTitle = `WorkspaceTopic_${suffix}`;
        await page.goto("/topics");
        await page.getByLabel("新话题标题").fill(topicTitle);
        await page.getByLabel("关注目的").fill("验证 Workspace 端到端闭环");
        await page.getByRole("button", { name: "新建话题", exact: true }).click();
        await expect(page.getByText(`已创建话题「${topicTitle}」。`)).toBeVisible();

        await openStory(page, story1Id);
        const editStory1 = await expandEditSurface(page);
        await expect(editStory1.getByLabel("选择 Topic")).toContainText(topicTitle);
        await editStory1.getByLabel("选择 Topic").selectOption({ label: topicTitle });
        await editStory1.getByRole("button", { name: "加入", exact: true }).click();
        await expect.poll(async () => {
            const detail = await (await page.request.get(`/api/v1/stories/${encodeURIComponent(story1Id)}`)).json() as {
                topics?: { title: string }[];
            };
            return (detail.topics ?? []).some((item) => item.title === topicTitle);
        }, { timeout: 30_000 }).toBe(true);

        const story2Title = `WorkspaceStory2_${suffix}`;
        await openStory(page, story2Id);
        const editStory2 = await expandEditSurface(page);
        await editStory2.getByLabel("标题").fill(story2Title);
        await editStory2.getByRole("button", { name: "保存修改", exact: true }).click();
        await expect(page.locator("[data-story-id]")).toHaveText(story2Title);

        // 2. Return to a shell page (Story reading page omits SideNav by design) and navigate to /workspaces via side nav.
        await page.goto("/");
        await page.getByRole("navigation", { name: "主导航" }).getByRole("link", { name: "工作区", exact: true }).click();
        await page.waitForURL((url) => url.pathname === "/workspaces");
        await expect(page.getByRole("heading", { name: "工作区", exact: true })).toBeVisible();

        const workspaceTitle = `WorkspaceLoop_${suffix}`;
        await page.getByRole("button", { name: "新建工作区", exact: true }).click();
        const createDialog = page.getByRole("dialog");
        await createDialog.getByLabel("标题", { exact: true }).fill(workspaceTitle);
        await createDialog.getByLabel("说明", { exact: true }).fill("Workspace E2E 持续跟踪专题");
        await createDialog.getByRole("button", { name: /专题/ }).click();
        await createDialog.getByRole("button", { name: "创建工作区", exact: true }).click();

        await page.waitForURL((url) => /^\/workspaces\/[^/]+$/u.test(url.pathname));
        workspaceId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
        expect(workspaceId).toBeTruthy();

        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();
        await expect(page.getByText("尚未生成", { exact: true }).first()).toBeVisible();

        // 3. Bind the Topic and Story 2 through the bindings panel and save.
        const bindingsSection = page.locator("section").filter({
            has: page.getByRole("heading", { name: "输入来源", exact: true }),
        });
        const candidateSearchInput = bindingsSection.getByLabel("搜索话题、Story 或已保存视图…", { exact: true });

        await candidateSearchInput.fill(topicTitle);
        await candidateSearchInput.press("Enter");
        const topicCandidateRow = bindingsSection.locator("div")
            .filter({ has: page.getByText(topicTitle, { exact: true }) })
            .filter({ has: page.getByRole("button", { name: "添加", exact: true }) })
            .last();
        await expect(topicCandidateRow).toBeVisible({ timeout: 15_000 });
        await topicCandidateRow.getByRole("button", { name: "添加", exact: true }).click();
        await expect(bindingsSection.locator("ul").getByText(topicTitle, { exact: true })).toBeVisible();

        await candidateSearchInput.fill(story2Title);
        await candidateSearchInput.press("Enter");
        const storyCandidateRow = bindingsSection.locator("div")
            .filter({ has: page.getByText(story2Title, { exact: true }) })
            .filter({ has: page.getByRole("button", { name: "添加", exact: true }) })
            .last();
        await expect(storyCandidateRow).toBeVisible({ timeout: 15_000 });
        await storyCandidateRow.getByRole("button", { name: "添加", exact: true }).click();
        await expect(bindingsSection.locator("ul").getByText(story2Title, { exact: true })).toBeVisible();

        const saveBindingsPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/bindings`)
            && response.request().method() === "PUT");
        await bindingsSection.getByRole("button", { name: "保存输入来源", exact: true }).click();
        expect((await saveBindingsPromise).status()).toBe(200);
        await expect(bindingsSection.getByText("输入来源已保存", { exact: true })).toBeVisible();

        // 4. Add 2 checklist items, check 1, fill personal notes, save, reload and assert persistence.
        const interactionSection = page.locator("section").filter({
            has: page.getByRole("heading", { name: "进度与笔记", exact: true }),
        });
        const checklistInput = interactionSection.getByLabel("跟踪清单", { exact: true });
        await checklistInput.fill("核对核心时间线");
        await interactionSection.getByRole("button", { name: "添加", exact: true }).click();
        await checklistInput.fill("对比多方来源观点");
        await interactionSection.getByRole("button", { name: "添加", exact: true }).click();

        const firstItemCheckbox = interactionSection.locator("li", { hasText: "核对核心时间线" }).getByRole("checkbox");
        const secondItemCheckbox = interactionSection.locator("li", { hasText: "对比多方来源观点" }).getByRole("checkbox");
        await firstItemCheckbox.check();
        await expect(firstItemCheckbox).toBeChecked();
        await expect(secondItemCheckbox).not.toBeChecked();

        const notesText = "这是独立保存的工作区个人笔记，刷新报告后不能被覆盖。";
        await interactionSection.getByLabel("个人笔记", { exact: true }).fill(notesText);

        const saveInteractionPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/interaction-state`)
            && response.request().method() === "PUT");
        await interactionSection.getByRole("button", { name: "保存进度与笔记", exact: true }).click();
        expect((await saveInteractionPromise).status()).toBe(200);
        await expect(interactionSection.getByText("已保存", { exact: true })).toBeVisible();

        await page.reload();
        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();
        const reloadedInteraction = page.locator("section").filter({
            has: page.getByRole("heading", { name: "进度与笔记", exact: true }),
        });
        await expect(reloadedInteraction.locator("li", { hasText: "核对核心时间线" }).getByRole("checkbox")).toBeChecked();
        await expect(reloadedInteraction.locator("li", { hasText: "对比多方来源观点" }).getByRole("checkbox")).not.toBeChecked();
        await expect(reloadedInteraction.getByLabel("个人笔记", { exact: true })).toHaveValue(notesText);

        // 5. Generate v1 report: verify headline, Agent opinion badge, evidence drawer, freshness, and preserved interaction state.
        const generatePost = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/generations`)
            && response.request().method() === "POST");
        await page.getByRole("button", { name: "生成综合报告", exact: true }).click();
        expect((await generatePost).status()).toBe(202);

        await expect(page.getByRole("heading", { name: "Synthetic workspace report", exact: true }))
            .toBeVisible({ timeout: 90_000 });
        await expect(page.getByText("Agent 观点", { exact: true })).toBeVisible();
        await expect(page.getByText("内容最新", { exact: true }).first()).toBeVisible();

        await page.getByRole("button", { name: "来源证据 1", exact: true }).click();
        const evidenceDialog = page.getByRole("dialog");
        await expect(evidenceDialog).toBeVisible();
        await expect(evidenceDialog.getByRole("heading", { name: "来源证据", exact: true })).toBeVisible();
        await expect(evidenceDialog.locator('[data-deep-read-highlighted="true"]')).toBeVisible({ timeout: 15_000 });
        await evidenceDialog.getByRole("button", { name: "关闭来源证据", exact: true }).click();
        await expect(evidenceDialog).toHaveCount(0);

        await expect(reloadedInteraction.locator("li", { hasText: "核对核心时间线" }).getByRole("checkbox")).toBeChecked();
        await expect(reloadedInteraction.locator("li", { hasText: "对比多方来源观点" }).getByRole("checkbox")).not.toBeChecked();
        await expect(reloadedInteraction.getByLabel("个人笔记", { exact: true })).toHaveValue(notesText);

        // 6. Switch default model to failing model and regenerate: verify failure alert while v1 and interaction state stay intact.
        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: failingModel.id } })).status()).toBe(200);
        const regeneratePost = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/generations`)
            && response.request().method() === "POST");
        await page.getByRole("button", { name: "重新生成", exact: true }).click();
        expect((await regeneratePost).status()).toBe(202);

        await expect(
            page.getByRole("alert").filter({ hasText: "综合报告生成失败，已有版本未被覆盖" }),
        ).toBeVisible({ timeout: 90_000 });
        await expect(page.getByRole("heading", { name: "Synthetic workspace report", exact: true })).toBeVisible();
        await expect(page.getByText("Agent 观点", { exact: true })).toBeVisible();
        await expect(reloadedInteraction.locator("li", { hasText: "核对核心时间线" }).getByRole("checkbox")).toBeChecked();
        await expect(reloadedInteraction.locator("li", { hasText: "对比多方来源观点" }).getByRole("checkbox")).not.toBeChecked();
        await expect(reloadedInteraction.getByLabel("个人笔记", { exact: true })).toHaveValue(notesText);

        // 7. Pin workspace to spotlight, add workspace-list block on /, verify both render and navigate to /workspaces/[id].
        const pinResponsePromise = page.waitForResponse((response) =>
            response.url().includes("/api/v1/spotlight-placements")
            && response.request().method() === "POST");
        await page.getByRole("button", { name: "固定到热点", exact: true }).click();
        const pinResponse = await pinResponsePromise;
        expect([200, 201]).toContain(pinResponse.status());
        const pinnedPlacement = spotlightPlacementSchema.parse(await pinResponse.json());
        pinnedPlacementId = pinnedPlacement.id;
        expect(pinnedPlacement.targetType).toBe("workspace");
        expect(pinnedPlacement.targetId).toBe(workspaceId);
        await expect(page.getByText("已固定到热点", { exact: true })).toBeVisible();

        await page.goto("/");
        const spotlightBlock = page.locator('[data-block-type="spotlight"]').first();
        await expect(spotlightBlock).toBeVisible();
        const spotlightItem = spotlightBlock.locator("li")
            .filter({ hasText: "工作区" })
            .filter({ hasText: workspaceTitle })
            .first();
        await expect(spotlightItem).toBeVisible();

        await page.getByRole("button", { name: "编辑看板", exact: true }).click();
        const blockTypeSelect = page.getByLabel("新增区块类型").first();
        await blockTypeSelect.selectOption("workspace-list");
        const createBlockResponsePromise = page.waitForResponse((response) =>
            response.url().includes("/api/v1/board-blocks")
            && response.request().method() === "POST");
        await page.getByRole("button", { name: "添加区块", exact: true }).first().click();
        const createBlockResponse = await createBlockResponsePromise;
        expect([200, 201]).toContain(createBlockResponse.status());
        const updatedBoard = boardDetailSchema.parse(await createBlockResponse.json());
        const addedWorkspaceBlock = updatedBoard.sections
            .flatMap((section) => section.blocks)
            .find((block) => block.type === "workspace-list");
        expect(addedWorkspaceBlock).toBeTruthy();
        createdBlockId = addedWorkspaceBlock!.id;
        await page.getByRole("button", { name: "完成编辑", exact: true }).click();

        const workspaceListBlock = page.locator('[data-block-type="workspace-list"]').first();
        await expect(workspaceListBlock).toBeVisible();
        const workspaceListButton = workspaceListBlock
            .locator(`li[data-workspace-id="${workspaceId}"]`)
            .getByRole("button");
        await expect(workspaceListButton).toContainText(workspaceTitle);
        await expect(workspaceListButton).toContainText("v1");
        await workspaceListButton.click();
        await page.waitForURL((url) => url.pathname === `/workspaces/${encodeURIComponent(workspaceId!)}`);
        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();

        await page.goto("/");
        await page.locator('[data-block-type="spotlight"]').first()
            .locator("li")
            .filter({ hasText: "工作区" })
            .filter({ hasText: workspaceTitle })
            .first()
            .getByRole("button", { name: `工作区 ${workspaceTitle}`, exact: true })
            .click();
        await page.waitForURL((url) => url.pathname === `/workspaces/${encodeURIComponent(workspaceId!)}`);
        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();

        expect(errors).toEqual([]);
    } finally {
        if (createdBlockId) {
            await page.request.post(`/api/v1/board-blocks/${encodeURIComponent(createdBlockId)}/removals`);
        }
        if (pinnedPlacementId) {
            await page.request.post(`/api/v1/spotlight-placements/${encodeURIComponent(pinnedPlacementId)}/removals`);
        }
        if (workspaceId) {
            await page.request.post(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/removals`);
        }
        await page.request.put("/api/v1/system/config", { data: { defaultModelId: previous.defaultModelId } });
        if (failingModelId && providerId && failingModelVersion !== null) {
            await page.request.delete(`/api/v1/model-providers/${providerId}/models/${failingModelId}`, {
                headers: headers(),
                data: { expectedVersion: failingModelVersion },
            });
        }
        if (workingModelId && providerId && workingModelVersion !== null) {
            await page.request.delete(`/api/v1/model-providers/${providerId}/models/${workingModelId}`, {
                headers: headers(),
                data: { expectedVersion: workingModelVersion },
            });
        }
        if (providerId && providerVersion !== null) {
            await page.request.delete(`/api/v1/model-providers/${providerId}`, {
                headers: headers(),
                data: { expectedVersion: providerVersion },
            });
        }
    }
});
