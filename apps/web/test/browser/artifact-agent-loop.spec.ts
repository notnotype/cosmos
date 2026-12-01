import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    boardDetailSchema,
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    spotlightPlacementSchema,
    storyAgentCandidateRecordSchema,
    systemConfigDtoSchema,
} from "@cosmos/api-views";
import { ingestFeed, openStory, waitForStoryId } from "../support/story-flow";

test("artifact and agent loop spans reading page, organize tabs, board spotlight and artifact-list block", async ({ page }) => {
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
    let createdBlockId: string | null = null;
    let pinnedPlacementId: string | null = null;

    try {
        const source = await ingestFeed(page, "Artifact agent loop E2E");
        const storyId = await waitForStoryId(page, source);

        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: "Synthetic Artifact Loop Provider",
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
                name: "Synthetic Artifact Loop Model",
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

        // 1. Story reading page: generate deep read and pin artifact to board spotlight.
        await openStory(page, storyId);
        const deepReadPanel = page.getByRole("region", { name: "深入阅读", exact: true });
        await expect(deepReadPanel).toHaveAttribute("id", "story-deep-read");
        const deepReadPost = page.waitForResponse((response) =>
            response.url().includes(`/stories/${encodeURIComponent(storyId)}/deep-reads`)
            && response.request().method() === "POST");
        await deepReadPanel.getByRole("button", { name: "生成深入阅读", exact: true }).click();
        expect((await deepReadPost).status()).toBe(202);
        await expect(deepReadPanel.getByRole("heading", { name: "Synthetic deep-read report", exact: true }))
            .toBeVisible({ timeout: 90_000 });

        const pinResponsePromise = page.waitForResponse((response) =>
            response.url().includes("/api/v1/spotlight-placements")
            && response.request().method() === "POST");
        await deepReadPanel.getByRole("button", { name: "固定报告到看板", exact: true }).click();
        const pinResponse = await pinResponsePromise;
        expect([200, 201]).toContain(pinResponse.status());
        const pinnedPlacement = spotlightPlacementSchema.parse(await pinResponse.json());
        pinnedPlacementId = pinnedPlacement.id;
        expect(pinnedPlacement.targetType).toBe("artifact");
        expect(pinnedPlacement.targetStoryId).toBe(storyId);
        await expect(page.getByText("已将深入阅读报告固定到看板热点区。")).toBeVisible();

        // 2. Organize artifacts tab lists the report and links directly to #story-deep-read.
        await page.goto("/organize?tab=artifacts");
        const expectedReportHref = `/stories/${encodeURIComponent(storyId)}#story-deep-read`;
        const reportLink = page.locator(`a[href="${expectedReportHref}"]`, { hasText: "打开报告" }).first();
        await expect(reportLink).toBeVisible();
        await expect(page.getByText("Synthetic deep-read report").first()).toBeVisible();
        await expect(page.getByText("v1").first()).toBeVisible();
        await reportLink.click();
        await page.waitForURL((url) => url.pathname === `/stories/${encodeURIComponent(storyId)}` && url.hash === "#story-deep-read");
        await expect(page.locator("#story-deep-read")).toBeVisible();

        // 3. Home board spotlight renders the artifact badge & navigates to #story-deep-read.
        await page.goto("/");
        const spotlightItem = page.locator("li", { hasText: "Synthetic deep-read report" })
            .filter({ hasText: "报告" })
            .first();
        await expect(spotlightItem).toBeVisible();
        await spotlightItem.getByRole("button", { name: "报告 Synthetic deep-read report", exact: true }).click();
        await page.waitForURL((url) => url.pathname === `/stories/${encodeURIComponent(storyId)}` && url.hash === "#story-deep-read");
        await expect(page.locator("#story-deep-read")).toBeVisible();

        // 4. Home board edit mode adds an artifact-list block showing the report & version.
        await page.goto("/");
        await page.getByRole("button", { name: "编辑看板", exact: true }).click();
        const blockTypeSelect = page.getByLabel("新增区块类型").first();
        await blockTypeSelect.selectOption("artifact-list");
        const createBlockResponsePromise = page.waitForResponse((response) =>
            response.url().includes("/api/v1/board-blocks")
            && response.request().method() === "POST");
        await page.getByRole("button", { name: "添加区块", exact: true }).first().click();
        const createBlockResponse = await createBlockResponsePromise;
        expect([200, 201]).toContain(createBlockResponse.status());
        const updatedBoard = boardDetailSchema.parse(await createBlockResponse.json());
        const addedArtifactBlock = updatedBoard.sections
            .flatMap((section) => section.blocks)
            .find((block) => block.type === "artifact-list");
        expect(addedArtifactBlock).toBeTruthy();
        createdBlockId = addedArtifactBlock!.id;
        await expect(page.getByText("深入阅读报告").first()).toBeVisible();
        await page.getByRole("button", { name: "完成编辑", exact: true }).click();

        const artifactBlockItem = page.getByRole("region", { name: "热点" })
            .getByRole("button", { name: /Synthetic deep-read report.*v1/ })
            .first();
        await expect(artifactBlockItem).toBeVisible();

        // 5. Story Agent generation -> global candidates queue on /organize?tab=candidates -> reject.
        await openStory(page, storyId);
        const agentPanel = page.getByRole("region", { name: "Agent 建议", exact: true });
        const generateCandidatePost = page.waitForResponse((response) =>
            response.url().includes(`/stories/${encodeURIComponent(storyId)}/agent-candidates`)
            && response.request().method() === "POST");
        await agentPanel.getByRole("button", { name: "生成建议", exact: true }).click();
        expect((await generateCandidatePost).status()).toBe(202);

        let generatedCandidateId: string | null = null;
        await expect.poll(async () => {
            const response = await page.request.get(`/api/v1/stories/${encodeURIComponent(storyId)}/agent-candidates`);
            if (response.status() !== 200) return 0;
            const list = storyAgentCandidateRecordSchema.array().parse(await response.json());
            generatedCandidateId = list[0]?.candidate.id ?? null;
            return list.length;
        }, { timeout: 90_000, intervals: [500, 1000, 2000] }).toBeGreaterThan(0);
        expect(generatedCandidateId).toBeTruthy();

        await page.goto("/organize?tab=candidates");
        const candidateCard = page.locator("li", { has: page.locator(`a[href="/stories/${encodeURIComponent(storyId)}"]`) }).first();
        await expect(candidateCard).toBeVisible();
        const rejectResponsePromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/story-agent-candidates/${encodeURIComponent(generatedCandidateId!)}/decision`)
            && response.request().method() === "POST");
        await candidateCard.getByRole("button", { name: "拒绝", exact: true }).click();
        expect([200, 201]).toContain((await rejectResponsePromise).status());
        await expect(page.getByText("已拒绝建议").first()).toBeVisible();

        await page.getByRole("button", { name: "已拒绝", exact: true }).click();
        const rejectedCard = page.locator("li", { has: page.locator(`a[href="/stories/${encodeURIComponent(storyId)}"]`) }).first();
        await expect(rejectedCard).toBeVisible();
        await expect(rejectedCard).toContainText("已拒绝");

        expect(errors).toEqual([]);
    } finally {
        if (createdBlockId) {
            await page.request.post(`/api/v1/board-blocks/${encodeURIComponent(createdBlockId)}/removals`);
        }
        if (pinnedPlacementId) {
            await page.request.post(`/api/v1/spotlight-placements/${encodeURIComponent(pinnedPlacementId)}/removals`);
        }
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
