import { describe, expect, it } from "vitest";
import { CosmosTransportError, HttpCosmosClient } from "../../src/index.js";

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("HttpCosmosClient SystemConfig", () => {
    it("reads the new config endpoint with a deleted model", async () => {
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async (input) => {
            expect(String(input)).toBe("http://localhost:4310/api/v1/system/config");
            return jsonResponse({ defaultModelId: "deleted-model", defaultModel: null, storyAgentTimeoutSeconds: 300 });
        } });
        expect(await client.getSystemConfig()).toEqual({ defaultModelId: "deleted-model", defaultModel: null, storyAgentTimeoutSeconds: 300 });
    });

    it("parses a full default model including zero price and version metadata", async () => {
        const model = {
            id: "model-one", providerId: "provider-one", modelId: "upstream-model", name: "Model One",
            contextWindow: 128000, maxOutputTokens: 4096, inputPricePerMillion: 0, outputPricePerMillion: 2,
            cacheWritePricePerMillion: 0, cacheReadPricePerMillion: 0.1,
            currency: "CNY", tieredPricingEnabled: true, tieredPricingThreshold: 1000,
            highInputPricePerMillion: 1, highOutputPricePerMillion: 4,
            highCacheWritePricePerMillion: 0, highCacheReadPricePerMillion: 0.2,
            version: 2, createdAt: "2026-11-10T00:00:00.000Z", updatedAt: "2026-11-10T01:00:00.000Z",
        };
        const response = { defaultModelId: model.id, defaultModel: model, storyAgentTimeoutSeconds: 300 };
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async () => jsonResponse(response) });
        expect(await client.getSystemConfig()).toEqual(response);
    });

    it.each(["model/one", null])("updates the new config endpoint with %s", async (defaultModelId) => {
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async (input, init) => {
            expect(String(input)).toBe("http://localhost:4310/api/v1/system/config");
            expect(init?.method).toBe("PUT");
            expect(JSON.parse(String(init?.body))).toEqual({ defaultModelId });
            return jsonResponse({ defaultModelId });
        } });
        expect(await client.updateSystemConfig({ defaultModelId })).toEqual({ defaultModelId });
    });

    it("updates only the timeout field", async () => {
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async (_input, init) => {
            expect(JSON.parse(String(init?.body))).toEqual({ storyAgentTimeoutSeconds: 900 });
            return jsonResponse({ storyAgentTimeoutSeconds: 900 });
        } });
        await expect(client.updateSystemConfig({ storyAgentTimeoutSeconds: 900 }))
            .resolves.toEqual({ storyAgentTimeoutSeconds: 900 });
    });
    it("validates config writes before making a request", async () => {
        let called = false;
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async () => {
            called = true;
            return jsonResponse({ defaultModelId: null });
        } });
        await expect(client.updateSystemConfig({ defaultModelId: " " })).rejects.toThrow();
        expect(called).toBe(false);
    });

    it.each([404, 409, 503])("preserves API errors (%s) for actionable UI messages", async (status) => {
        const body = {
            code: status === 404 ? "not_found" : status === 409 ? "invalid_model_selection" : "dependency_unavailable",
            message: "Model is unavailable.", requestId: "request-42", retryable: status === 503,
        };
        const client = new HttpCosmosClient({ baseUrl: "http://localhost:4310", fetch: async () => jsonResponse(body, status) });
        const result = client.updateSystemConfig({ defaultModelId: "model-one" });
        await expect(result).rejects.toBeInstanceOf(CosmosTransportError);
        await expect(result).rejects.toMatchObject({ status, body });
    });
});
