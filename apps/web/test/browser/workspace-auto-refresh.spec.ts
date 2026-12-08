import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    systemConfigDtoSchema,
    workspaceDetailSchema,
} from "@cosmos/api-views";
import {
    expandEditSurface,
    ingestFeed,
    openStory,
    waitForStoryIds,
} from "../support/story-flow";

test("workspace auto-refresh configures schedule policy in UI, persists badges, and updates live via SSE", async ({ page }) => {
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
    let workspaceId: string | null = null;

    try {
        const suffix = randomUUID().slice(0, 8);
        const source = await ingestFeed(page, "Workspace auto-refresh E2E");
        const [story1Id] = await waitForStoryIds(page, source, 1);

        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: `Synthetic AutoRefresh Provider ${suffix}`,
                api: "openai-completions",
                baseUrl: "https://story-agent.e2e.invalid/v1",
                apiKey: "e2e-synthetic-key",
            },
        });
        expect(providerResponse.status()).toBe(201);
        const provider = modelProviderSnapshotSchema.parse(await providerResponse.json());
        providerId = provider.id;
        providerVersion = provider.version;

        const modelResponse = await page.request.post(`/api/v1/model-providers/${provider.id}/models`, {
            headers: headers(),
            data: {
                modelId: "synthetic-workspace",
                name: `Synthetic AutoRefresh Model ${suffix}`,
                contextWindow: 4096,
                maxOutputTokens: 512,
                inputPricePerMillion: 1,
                outputPricePerMillion: 2,
                cacheWritePricePerMillion: 0,
                cacheReadPricePerMillion: 0,
                currency: "USD",
            },
        });
        expect(modelResponse.status()).toBe(201);
        const workingModel = configuredModelSnapshotSchema.parse(await modelResponse.json());
        workingModelId = workingModel.id;
        workingModelVersion = workingModel.version;

        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: workingModel.id } })).status()).toBe(200);

        // Give Story 1 a unique title for deterministic candidate binding search.
        const storyTitle = `AutoRefreshStory_${suffix}`;
        await openStory(page, story1Id);
        const editStory = await expandEditSurface(page);
        await editStory.getByLabel("标题").fill(storyTitle);
        await editStory.getByRole("button", { name: "保存修改", exact: true }).click();
        await expect(page.locator("[data-story-id]")).toHaveText(storyTitle);

        // 1. Create workspace on /workspaces and bind Story 1.
        const workspaceTitle = `AutoRefreshWS_${suffix}`;
        await page.goto("/workspaces");
        await page.getByRole("button", { name: "新建工作区", exact: true }).click();
        const createDialog = page.getByRole("dialog");
        await createDialog.getByLabel("标题", { exact: true }).fill(workspaceTitle);
        await createDialog.getByLabel("说明", { exact: true }).fill("验证工作区定时自动刷新与实时更新");
        await createDialog.getByRole("button", { name: "创建工作区", exact: true }).click();

        await page.waitForURL((url) => /^\/workspaces\/[^/]+$/u.test(url.pathname));
        workspaceId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
        expect(workspaceId).toBeTruthy();

        // 2. Open "编辑信息" dialog BEFORE adding bindings (so Worker skips with bindingCount=0),
        //    enable auto-refresh, verify default onlyWhenStale, pick 1-hour preset and save.
        await page.getByRole("button", { name: "编辑信息", exact: true }).click();
        const editDialog = page.getByRole("dialog");
        const enableCheckbox = editDialog.getByLabel("按周期自动刷新综合报告", { exact: true });
        await enableCheckbox.check();
        await expect(enableCheckbox).toBeChecked();

        const staleOnlyCheckbox = editDialog.getByLabel("仅在绑定来源有更新时刷新", { exact: true });
        await expect(staleOnlyCheckbox).toBeChecked();

        await editDialog.getByRole("button", { name: "每 1 小时", exact: true }).click();
        await expect(editDialog.getByLabel("刷新周期（分钟）", { exact: true })).toHaveValue("60");

        const saveMetaPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}`)
            && response.request().method() === "PATCH");
        await editDialog.getByRole("button", { name: "保存修改", exact: true }).click();
        expect((await saveMetaPromise).status()).toBe(200);
        await expect(editDialog).toHaveCount(0);

        // 3. Verify badge on detail page, after reload, and on /workspaces list page.
        const hourlyBadgeText = "每 1 小时 自动刷新（有更新时）";
        await expect(page.getByText(hourlyBadgeText, { exact: true })).toBeVisible();

        await page.reload();
        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();
        await expect(page.getByText(hourlyBadgeText, { exact: true })).toBeVisible();

        await page.goto("/workspaces");
        const workspaceCard = page.locator("article, li, div").filter({
            has: page.getByRole("link", { name: workspaceTitle, exact: true }),
        }).first();
        await expect(workspaceCard.getByText(hourlyBadgeText, { exact: true })).toBeVisible();

        // 4. Lower intervalMs to 1_500ms via API while still at 0 bindings, then open detail page and bind Story 1:
        //    Worker auto-enqueues & publishes revision 1 without manual generate or reload, and SSE updates the page live.
        const latestDetail = workspaceDetailSchema.parse(
            await (await page.request.get(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}`)).json(),
        );
        const speedUpResponse = await page.request.patch(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}`, {
            headers: headers(),
            data: {
                expectedRevision: latestDetail.revision,
                refreshPolicy: { enabled: true, intervalMs: 1_500, onlyWhenStale: true },
            },
        });
        expect(speedUpResponse.status()).toBe(200);

        await page.goto(`/workspaces/${encodeURIComponent(workspaceId!)}`);
        await expect(page.getByRole("heading", { name: workspaceTitle, exact: true })).toBeVisible();
        await expect(page.getByText("尚未生成", { exact: true }).first()).toBeVisible();
        const bindingsSection = page.locator("section").filter({
            has: page.getByRole("heading", { name: "输入来源", exact: true }),
        });
        const candidateSearchInput = bindingsSection.getByLabel("搜索话题、Story 或已保存视图…", { exact: true });
        await candidateSearchInput.fill(storyTitle);
        await candidateSearchInput.press("Enter");
        const storyCandidateRow = bindingsSection.locator("div")
            .filter({ has: page.getByText(storyTitle, { exact: true }) })
            .filter({ has: page.getByRole("button", { name: "添加", exact: true }) })
            .last();
        await expect(storyCandidateRow).toBeVisible({ timeout: 15_000 });
        await storyCandidateRow.getByRole("button", { name: "添加", exact: true }).click();

        const saveBindingsPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/bindings`)
            && response.request().method() === "PUT");
        await bindingsSection.getByRole("button", { name: "保存输入来源", exact: true }).click();
        expect((await saveBindingsPromise).status()).toBe(200);

        await expect(page.getByRole("heading", { name: "Synthetic workspace report", exact: true }))
            .toBeVisible({ timeout: 90_000 });
        await expect(page.getByText("内容最新", { exact: true }).first()).toBeVisible();
        expect(errors).toEqual([]);
    } finally {
        if (workspaceId) {
            await page.request.post(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/removals`);
        }
        await page.request.put("/api/v1/system/config", { data: { defaultModelId: previous.defaultModelId } });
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
