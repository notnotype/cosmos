import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import {
    boardDetailSchema,
    configuredModelSnapshotSchema,
    modelProviderSnapshotSchema,
    systemConfigDtoSchema,
} from "@cosmos/api-views";
import { ingestFeed, openStory, expandEditSurface, waitForStoryIds } from "../support/story-flow";

test("custom HTML workspace renders in isolated sandbox, blocks host/network escape, preserves previous version on malicious output, and renders card-only on board", async ({ page }) => {
    test.setTimeout(120_000);
    const unexpectedErrors: string[] = [];
    const outboundSandboxRequests: string[] = [];

    page.on("pageerror", (error) => unexpectedErrors.push(error.message));
    page.on("console", (message) => {
        if (message.type() !== "error") return;
        const text = message.text();
        // Runtime security probes intentionally trigger CSP connect-src violations inside the sandbox iframe.
        if (/Content Security Policy|Refused to connect|sandbox_probe/i.test(text)) return;
        unexpectedErrors.push(text);
    });
    page.on("request", (request) => {
        const url = request.url();
        if (url.includes("sandbox_probe") || url.includes("example.invalid") || url.includes("ws-sandbox-probe")) {
            outboundSandboxRequests.push(`${request.method()} ${url}`);
        }
    });
    page.on("requestfailed", (request) => {
        const url = request.url();
        const reason = request.failure()?.errorText ?? "";
        if (reason === "net::ERR_ABORTED" && url.includes("_rsc=")) return;
        if (url.includes("sandbox_probe") || url.includes("example.invalid") || url.includes("ws-sandbox-probe")) return;
        unexpectedErrors.push(`${request.method()} ${url} (${reason})`);
    });

    const origin = `http://127.0.0.1:${process.env.COSMOS_E2E_WEB_PORT ?? "4173"}`;
    const headers = () => ({ origin, "idempotency-key": randomUUID() });
    const previous = systemConfigDtoSchema.parse(await (await page.request.get("/api/v1/system/config")).json());

    let providerId: string | null = null;
    let providerVersion: number | null = null;
    let workingModelId: string | null = null;
    let workingModelVersion: number | null = null;
    let maliciousModelId: string | null = null;
    let maliciousModelVersion: number | null = null;
    let workspaceId: string | null = null;
    let createdBlockId: string | null = null;

    try {
        const suffix = randomUUID().slice(0, 8);
        const source = await ingestFeed(page, "Custom HTML Sandbox E2E");
        const [storyId] = await waitForStoryIds(page, source, 1);

        const storyTitle = `CustomSandboxStory_${suffix}`;
        await openStory(page, storyId);
        const editStory = await expandEditSurface(page);
        await editStory.getByLabel("标题").fill(storyTitle);
        await editStory.getByRole("button", { name: "保存修改", exact: true }).click();
        await expect(page.locator("[data-story-id]")).toHaveText(storyTitle);

        const providerResponse = await page.request.post("/api/v1/model-providers", {
            headers: headers(),
            data: {
                name: `Synthetic Sandbox Provider ${suffix}`,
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
                    contextWindow: 32768,
                    maxOutputTokens: 12000,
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

        const workingModel = await createModel("synthetic-workspace", `Sandbox Working ${suffix}`);
        workingModelId = workingModel.id;
        workingModelVersion = workingModel.version;

        const maliciousModel = await createModel("synthetic-workspace-malicious", `Sandbox Malicious ${suffix}`);
        maliciousModelId = maliciousModel.id;
        maliciousModelVersion = maliciousModel.version;

        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: workingModel.id } })).status()).toBe(200);

        // Seed a host localStorage sentinel to prove the sandbox cannot read host storage.
        await page.goto("/workspaces");
        await page.evaluate(() => window.localStorage.setItem("cosmos_sandbox_secret", "HOST_SECRET_DO_NOT_READ"));

        // 1. Create a `custom` workspace via UI.
        const workspaceTitle = `CustomSandbox_${suffix}`;
        await page.getByRole("button", { name: "新建工作区", exact: true }).click();
        const createDialog = page.getByRole("dialog");
        await createDialog.getByLabel("标题", { exact: true }).fill(workspaceTitle);
        await createDialog.getByLabel("说明", { exact: true }).fill("验证隔离自定义页面沙箱");
        await createDialog.getByRole("button", { name: /自定义页面/ }).click();
        await createDialog.getByRole("button", { name: "创建工作区", exact: true }).click();

        await page.waitForURL((url) => /^\/workspaces\/[^/]+$/u.test(url.pathname));
        workspaceId = decodeURIComponent(new URL(page.url()).pathname.split("/").pop() ?? "");
        expect(workspaceId).toBeTruthy();

        // 2. Bind Story and save host interaction state (notes + checklist).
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
        await expect(bindingsSection.locator("ul").getByText(storyTitle, { exact: true })).toBeVisible();
        const saveBindingsPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/bindings`)
            && response.request().method() === "PUT");
        await bindingsSection.getByRole("button", { name: "保存输入来源", exact: true }).click();
        expect((await saveBindingsPromise).status()).toBe(200);
        await expect(bindingsSection.getByText("输入来源已保存", { exact: true })).toBeVisible();

        const interactionSection = page.locator("section").filter({
            has: page.getByRole("heading", { name: "进度与笔记", exact: true }),
        });
        const hostNote = `Host note preserved ${suffix}`;
        const hostTask = `Host task preserved ${suffix}`;
        await interactionSection.getByLabel("跟踪清单", { exact: true }).fill(hostTask);
        await interactionSection.getByRole("button", { name: "添加", exact: true }).click();
        await interactionSection.getByLabel("个人笔记", { exact: true }).fill(hostNote);
        const saveInteractionPromise = page.waitForResponse((response) =>
            response.url().includes(`/api/v1/workspaces/${encodeURIComponent(workspaceId!)}/interaction-state`)
            && response.request().method() === "PUT");
        await interactionSection.getByRole("button", { name: "保存进度与笔记", exact: true }).click();
        expect((await saveInteractionPromise).status()).toBe(200);
        await expect(interactionSection.getByText("已保存", { exact: true })).toBeVisible();
        // 3. Trigger custom HTML generation and verify sandbox attributes, interactive JS, runtime security probes, and evidence drawer.
        await page.getByRole("button", { name: "生成综合报告", exact: true }).click();
        const iframe = page.getByTestId("workspace-custom-html-iframe");
        await expect(iframe).toBeVisible({ timeout: 30_000 });
        await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
        await expect(iframe).toHaveAttribute("referrerpolicy", "no-referrer");
        await expect(page.getByText("隔离视图", { exact: true })).toBeVisible();
        await expect(page.getByText("Interactive custom workspace summary.", { exact: true })).toBeVisible();

        const frame = page.frameLocator('[data-testid="workspace-custom-html-iframe"]');
        await expect(frame.locator("#toggle-state")).toHaveText("初始状态");
        await frame.locator("#toggle-btn").click();
        await expect(frame.locator("#toggle-state")).toHaveText("已切换状态");

        // Verify all runtime attack probes were blocked by opaque-origin sandbox + CSP.
        await expect(frame.locator("#probe-results")).not.toHaveText("running", { timeout: 15_000 });
        const probeJson = await frame.locator("#probe-results").textContent();
        expect(JSON.parse(probeJson ?? "{}")).toEqual({
            originNull: true,
            parentDocBlocked: true,
            localStorageBlocked: true,
            cookieBlocked: true,
            apiFetchBlocked: true,
            extFetchBlocked: true,
            wsBlocked: true,
        });
        expect(outboundSandboxRequests).toEqual([]);

        // Verify evidence drawer opens from host provenance header.
        await page.getByRole("button", { name: "来源证据 1", exact: true }).click();
        const evidenceDialog = page.getByRole("dialog");
        await expect(evidenceDialog).toBeVisible();
        await evidenceDialog.getByRole("button", { name: "关闭来源证据", exact: true }).click();

        // 4. Switch to malicious model, regenerate, verify rejection preserves rev 1 custom HTML and host interaction state.
        expect((await page.request.put("/api/v1/system/config", { data: { defaultModelId: maliciousModel.id } })).status()).toBe(200);
        await page.getByRole("button", { name: "重新生成", exact: true }).click();
        await expect(page.getByText("模型返回的结果无法使用，请尝试更换模型后重新生成。")).toBeVisible({ timeout: 30_000 });

        await expect(iframe).toBeVisible();
        await expect(frame.locator("#fact-text")).toBeVisible();
        await expect(interactionSection.getByLabel("个人笔记")).toHaveValue(hostNote);
        await expect(interactionSection.getByText(hostTask)).toBeVisible();

        // 5. Add workspace-list block on default board and confirm card-only rendering (0 iframes on home board).
        await page.goto("/");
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
        const workspaceCardButton = workspaceListBlock
            .locator(`li[data-workspace-id="${workspaceId}"]`)
            .getByRole("button");
        await expect(workspaceCardButton).toContainText(workspaceTitle);
        await expect(workspaceCardButton).toContainText("自定义页面");
        await expect(page.locator("iframe")).toHaveCount(0);

        expect(unexpectedErrors).toEqual([]);
    } finally {
        await page.request.put("/api/v1/system/config", { data: { defaultModelId: previous.defaultModelId } }).catch(() => {});
        if (createdBlockId) {
            await page.request.post(`/api/v1/board-blocks/${encodeURIComponent(createdBlockId)}/removals`).catch(() => {});
        }
        if (workspaceId) {
            await page.request.post(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}/removals`).catch(() => {});
        }
        if (workingModelId && workingModelVersion !== null) {
            await page.request.delete(`/api/v1/configured-models/${encodeURIComponent(workingModelId)}?expectedVersion=${workingModelVersion}`, { headers: headers() }).catch(() => {});
        }
        if (maliciousModelId && maliciousModelVersion !== null) {
            await page.request.delete(`/api/v1/configured-models/${encodeURIComponent(maliciousModelId)}?expectedVersion=${maliciousModelVersion}`, { headers: headers() }).catch(() => {});
        }
        if (providerId && providerVersion !== null) {
            await page.request.delete(`/api/v1/model-providers/${encodeURIComponent(providerId)}?expectedVersion=${providerVersion}`, { headers: headers() }).catch(() => {});
        }
    }
});
