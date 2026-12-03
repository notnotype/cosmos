import {
    systemConfigDtoSchema,
    updateSystemConfigCommandSchema,
    type SystemConfigDto,
    type UpdateSystemConfigCommand,
} from "../index.js";
import { ConfiguredModelsClient } from "./client-configured-models.js";

/**
 * 系统配置客户端：全局默认模型的读写。
 * 继承 ConfiguredModelsClient，在导出门面 (HttpCosmosClient) 之前插入继承链。
 */
export class SystemConfigClient extends ConfiguredModelsClient {
    async getSystemConfig(): Promise<SystemConfigDto> {
        return this.request("/api/v1/system/config", { schema: systemConfigDtoSchema });
    }

    async updateSystemConfig(input: UpdateSystemConfigCommand): Promise<UpdateSystemConfigCommand> {
        return this.request("/api/v1/system/config", {
            method: "PUT",
            body: updateSystemConfigCommandSchema.parse(input),
            schema: updateSystemConfigCommandSchema,
        });
    }
}
