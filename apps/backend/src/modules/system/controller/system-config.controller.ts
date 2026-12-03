import "reflect-metadata";
import { Body, Controller, Get, Header, HttpException, Inject, Put } from "@nestjs/common";
import type { SystemConfigService } from "../application/system-config.js";
import { updateSystemConfigCommandSchema } from "@cosmos/api-views";

type Service = Pick<SystemConfigService, "getConfig" | "updateConfig">;

function configFailure(error: unknown): never {
    let status = 503;
    let code = "dependency_unavailable";
    try {
        if (typeof error === "object" && error !== null && "code" in error) {
            if (error.code === "invalid_input") {
                status = 400;
                code = "invalid_input";
            } else if (error.code === "invalid_model_selection") {
                const missing = "reason" in error && error.reason === "not_found";
                status = missing ? 404 : 409;
                code = missing ? "not_found" : "invalid_model_selection";
            }
        }
    } catch { /* Dependency error accessors must not bypass response redaction. */ }
    throw new HttpException({ code, message: "System config operation failed." }, status);
}

@Controller()
export class SystemConfigController {
    constructor(@Inject("COSMOS_SYSTEM_CONFIG") private readonly config: Service) {}

    @Get("system/config")
    @Header("Cache-Control", "no-store")
    async getConfig() {
        try {
            return await this.config.getConfig();
        } catch (error) {
            return configFailure(error);
        }
    }

    @Put("system/config")
    @Header("Cache-Control", "no-store")
    async updateConfig(@Body() body: unknown) {
        const parsed = updateSystemConfigCommandSchema.safeParse(body);
        if (!parsed.success) {
            throw new HttpException({ code: "invalid_input", message: "Invalid system configuration." }, 400);
        }
        try {
            await this.config.updateConfig(parsed.data);
            return parsed.data;
        } catch (error) {
            return configFailure(error);
        }
    }
}
