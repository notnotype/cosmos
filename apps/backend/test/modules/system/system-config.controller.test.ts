import "reflect-metadata";
import { Module, RequestMethod } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { describe, expect, it } from "vitest";
import { SystemConfigService } from "../../../src/modules/system/application/system-config.js";
import { RequestExceptionFilter } from "../../../src/shared/http/request-logging.js";
import { SystemConfigController } from "../../../src/modules/system/controller/system-config.controller.js";
import { configureModelConfigurationBodyParsers } from "../../../src/shared/http/model-configuration-body-parser.js";
import type { Logger } from "@cosmos/logging";

function serviceWith(initialValue: string | null = null) {
    let value = initialValue;
    return new SystemConfigService({
        async getDefaultModelId() { return value; },
        async setDefaultModelId(modelId) { value = modelId; },
        async getStoryAgentTimeoutSeconds() { return 300; },
        async updateConfig(command) { if (command.defaultModelId !== undefined) await this.setDefaultModelId(command.defaultModelId); },
        async getSystemConfigWithModel() { return { defaultModelId: value, defaultModel: null, storyAgentTimeoutSeconds: 300 }; },
        async getModelSelection(id: string) { return { model: {
            id, providerId: "provider-a", modelId: "gpt-4", name: "GPT-4",
            contextWindow: 128000, maxOutputTokens: 4096, version: 1,
            currency: "USD", tieredPricingEnabled: false, tieredPricingThreshold: null,
            highInputPricePerMillion: null, highOutputPricePerMillion: null,
            highCacheWritePricePerMillion: null, highCacheReadPricePerMillion: null,
            createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
        }, providerState: "active" }; },
        async setDefaultModelWithValidation(id, validate) {
            validate(await this.getModelSelection(id));
            await this.setDefaultModelId(id);
        },
    });
}

function createLogger(): Logger {
    const logger: Logger = {
        child: () => logger, withContext: (_context, use) => use(),
        debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, close: async () => {},
    };
    return logger;
}

describe("SystemConfigController", () => {
    it.each([
        ["not_found", 404, "not_found"],
        ["inactive_provider", 409, "invalid_model_selection"],
    ] as const)("maps invalid selection reason %s on the existing PUT", async (reason, status, code) => {
        const service = Object.assign(serviceWith(), {
            async setDefaultModelId() {
                throw Object.assign(new Error("PRIVATE_SELECTION_DETAIL"), { code: "invalid_model_selection", reason });
            },
        });
        const controller = new SystemConfigController(service);
        await expect(controller.setDefaultModel({ modelId: "model-a" })).rejects.toMatchObject({
            status, response: { code, message: "System config operation failed." },
        });
    });

    it("gets and sets string or null default model IDs over isolated HTTP", async () => {
        const service = serviceWith("org/initial");
        @Module({
            controllers: [SystemConfigController],
            providers: [{ provide: "COSMOS_SYSTEM_CONFIG", useValue: service }],
        })
        class TestModule {}
        const app = await NestFactory.create<NestExpressApplication>(TestModule, {
            logger: false,
            bodyParser: false,
        });
        configureModelConfigurationBodyParsers(app);
        app.setGlobalPrefix("api/v1");
        app.useGlobalFilters(new RequestExceptionFilter(createLogger()));
        try {
            await app.listen(0, "127.0.0.1");
            const base = await app.getUrl();
            const get = () => fetch(`${base}/api/v1/config/default-model`);
            const put = (body: unknown) => fetch(`${base}/api/v1/config/default-model`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });

            const initial = await get();
            expect(initial.status).toBe(200);
            expect(initial.headers.get("cache-control")).toBe("no-store");
            expect(await initial.json()).toEqual({ modelId: "org/initial" });

            const setString = await put({ modelId: "org/selected" });
            expect(setString.status).toBe(200);
            expect(setString.headers.get("cache-control")).toBe("no-store");
            expect(await setString.json()).toEqual({ modelId: "org/selected" });
            expect(await (await get()).json()).toEqual({ modelId: "org/selected" });

            const setNull = await put({ modelId: null });
            expect(setNull.status).toBe(200);
            expect(setNull.headers.get("cache-control")).toBe("no-store");
            expect(await setNull.json()).toEqual({ modelId: null });
            expect(await (await get()).json()).toEqual({ modelId: null });
        } finally {
            await app.close();
        }
    });

    it("rejects malformed bodies and non-string model IDs as 400", async () => {
        const controller = new SystemConfigController(serviceWith());
        const invalidBodies: unknown[] = [null, "text", 12, true, [], {}, { other: "value" }];
        for (const body of invalidBodies) {
            await expect(controller.setDefaultModel(body)).rejects.toMatchObject({ status: 400 });
        }
        for (const modelId of [0, false, {}, []]) {
            await expect(controller.setDefaultModel({ modelId })).rejects.toMatchObject({ status: 400 });
        }
    });

    it("uses real service validation and preserves accepted surrounding whitespace", async () => {
        const writes: Array<string | null> = [];
        const service = new SystemConfigService({
            async getDefaultModelId() { return null; },
            async setDefaultModelId(modelId) { writes.push(modelId); },
            async getStoryAgentTimeoutSeconds() { return 300; },
            async updateConfig(command) { if (command.defaultModelId !== undefined) await this.setDefaultModelId(command.defaultModelId); },
            async getSystemConfigWithModel() { return { defaultModelId: null, defaultModel: null, storyAgentTimeoutSeconds: 300 }; },
            async getModelSelection(id: string) { return { model: {
                id, providerId: "provider-a", modelId: "gpt-4", name: "GPT-4",
                contextWindow: 128000, maxOutputTokens: 4096, version: 1,
                currency: "USD", tieredPricingEnabled: false, tieredPricingThreshold: null,
                highInputPricePerMillion: null, highOutputPricePerMillion: null,
                highCacheWritePricePerMillion: null, highCacheReadPricePerMillion: null,
                createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z",
            }, providerState: "active" }; },
            async setDefaultModelWithValidation(id, validate) {
                validate(await this.getModelSelection(id));
                await this.setDefaultModelId(id);
            },
        });
        const controller = new SystemConfigController(service);

        for (const modelId of ["", "   ", "x".repeat(201)]) {
            await expect(controller.setDefaultModel({ modelId })).rejects.toMatchObject({ status: 400 });
        }
        await expect(controller.setDefaultModel({ modelId: "  org/model  " }))
            .resolves.toEqual({ modelId: "  org/model  " });
        expect(writes).toEqual(["  org/model  "]);
    });

    it("maps dependency failures to a redacted 503", async () => {
        const secret = "PRIVATE_SYSTEM_CONFIG_DETAIL";
        const service = {
            async getDefaultModelId() { throw new Error(secret); },
            async setDefaultModelId() { throw Object.assign(new Error(secret), { code: "storage_down" }); },
            async getConfig(): Promise<never> { throw new Error(secret); },
            async updateConfig(): Promise<never> { throw new Error(secret); },
            async setDefaultModel(): Promise<never> { throw new Error(secret); },
        };
        const controller = new SystemConfigController(service);

        await expect(controller.getDefaultModel()).rejects.toMatchObject({ status: 503 });
        await expect(controller.setDefaultModel({ modelId: "org/model" }))
            .rejects.toMatchObject({ status: 503 });
        await expect(controller.getDefaultModel()).rejects.not.toThrow(secret);
    });

    it("registers the default-model GET and PUT routes with no-store metadata", async () => {
        const controller = SystemConfigController as unknown as { prototype: Record<string, unknown> };
        expect(Reflect.getMetadata("path", SystemConfigController)).toBe("/");

        for (const [name, method] of [["getDefaultModel", RequestMethod.GET], ["setDefaultModel", RequestMethod.PUT]] as const) {
            const handler = controller.prototype[name] as Function;
            expect(Reflect.getMetadata("path", handler)).toBe("config/default-model");
            expect(Reflect.getMetadata("method", handler)).toBe(method);
            expect(Reflect.getMetadata("__headers__", handler)).toContainEqual({
                name: "Cache-Control",
                value: "no-store",
            });
            expect(handler).toBeDefined();
        }
    });
});
