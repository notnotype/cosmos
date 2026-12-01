import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    storyAgentCandidateListSchema,
    systemConfigDtoSchema,
} from "@cosmos/api-views";
import {
    FEED_URL,
    planRowOf,
    readStoryDetail,
    uniqueSourceName,
    waitForStoryIds,
} from "../support/story-flow";

test("auto-enqueues post-ingest story understanding from plan policy and delivers pending candidates to organize queue", async ({ page }) => {
    test.setTimeout(300_000);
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
    let modelId: string | null = null;
    let modelVersion: number | null = null;

    try {
        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: "Synthetic Post-Ingest Provider",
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
                modelId: "synthetic-story-model",
                name: "Synthetic Post-Ingest Model",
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
        const model = configuredModelSnapshotSchema.parse(await modelResponse.json());
        modelId = model.id;
        modelVersion = model.version;

        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: model.id } })).status()).toBe(200);

        const sourceName = uniqueSourceName("自动理解闭环");
        await page.goto("/automation");
        await expect(page.getByRole("heading", { name: "自动化", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "新建来源" }).click();
        await page.getByLabel("名称", { exact: true }).fill(sourceName);
        await page.getByLabel("Feed URL").fill(FEED_URL);
        await page.getByRole("button", { name: "保存计划" }).click();
        await expect(page.getByText("采集计划已保存，当前为停用状态")).toBeVisible();

        const row = planRowOf(page, sourceName);
        await row.getByRole("button", { name: `启用 ${sourceName}`, exact: true }).click();
        await expect(page.getByText("已启用；可执行手动录入")).toBeVisible();

        await row.getByRole("button", { name: `自动理解 ${sourceName}`, exact: true }).click();
        const form = page.locator(`form[aria-label="自动理解策略 ${sourceName}"]`);
        await expect(form).toBeVisible();
        await form.getByLabel("采集入库后自动生成待审建议").check();
        await form.getByLabel("单次采集最多生成篇数（1–20）").fill("1");
        await form.getByRole("button", { name: "保存策略", exact: true }).click();

        await expect(page.getByText(`已保存 ${sourceName} 的自动理解策略`, { exact: false })).toBeVisible();
        await expect(row.getByText("自动理解：已开启 · 自动摘要与关键事实 · 每次最多 1 篇")).toBeVisible();

        // Trigger ingest without ever navigating to /stories/[id].
        await row.getByRole("button", { name: `立即抓取 ${sourceName}`, exact: true }).click();
        await expect(page.getByText("录入任务已排队", { exact: false }).first()).toBeVisible({ timeout: 15_000 });

        // Open /organize?tab=candidates immediately and let SSE push the auto-generated pending candidate.
        await page.goto("/organize?tab=candidates");
        await expect(page.getByRole("heading", { name: "整理", exact: true })).toBeVisible();

        const storyIds = await waitForStoryIds(page, sourceName, 1);
        const storyIdSet = new Set(storyIds);

        let matchedStoryId: string | null = null;
        let matchedCandidateId: string | null = null;
        await expect.poll(async () => {
            const response = await page.request.get("/api/v1/story-agent-candidates?status=pending&limit=50");
            if (response.status() !== 200) return null;
            const list = storyAgentCandidateListSchema.parse(await response.json());
            const found = list.items.find((item) => storyIdSet.has(item.candidate.storyId));
            matchedStoryId = found?.candidate.storyId ?? null;
            matchedCandidateId = found?.candidate.id ?? null;
            return matchedCandidateId;
        }, { timeout: 120_000, intervals: [500, 1000, 2000] }).toBeTruthy();

        const candidateHref = `/stories/${encodeURIComponent(matchedStoryId!)}`;
        const candidateCard = page.locator("li", { has: page.locator(`a[href="${candidateHref}"]`) }).first();
        await expect(candidateCard).toBeVisible({ timeout: 30_000 });
        await expect(candidateCard).toContainText("Synthetic generated title");

        const acceptResponsePromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/story-agent-candidates/${encodeURIComponent(matchedCandidateId!)}/decision`)
            && response.request().method() === "POST");
        await candidateCard.getByRole("button", { name: "接受", exact: true }).click();
        expect([200, 201]).toContain((await acceptResponsePromise).status());
        await expect(page.getByText("已接受建议").first()).toBeVisible();

        await page.getByRole("button", { name: "已接受", exact: true }).click();
        const acceptedCard = page.locator("li", { has: page.locator(`a[href="${candidateHref}"]`) }).first();
        await expect(acceptedCard).toBeVisible();
        await expect(acceptedCard).toContainText("已接受");

        const updatedStory = await readStoryDetail(page, matchedStoryId!);
        expect(updatedStory.title).toContain("Synthetic generated title");
        expect(errors).toEqual([]);
    } finally {
        await page.request.put("/api/v1/system/config", { data: { defaultModelId: previous.defaultModelId } });
        if (modelId && providerId && modelVersion !== null) {
            await page.request.delete(`/api/v1/model-providers/${providerId}/models/${modelId}`, {
                headers: headers(),
                data: { expectedVersion: modelVersion },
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
