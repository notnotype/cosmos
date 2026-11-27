import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { SystemConfigService } from "./application/system-config.js";
import type { SystemOperationsPort } from "./ports/system-operations.port.js";
import { SystemConfigController } from "./controller/system-config.controller.js";
import { SYSTEM_OPERATIONS_PORT, SystemOperationsController } from "./controller/system-operations.controller.js";

export interface SystemModuleOptions {
    systemConfig: Pick<SystemConfigService, "getDefaultModelId" | "setDefaultModelId" | "getConfig" | "updateConfig">;
    operations: SystemOperationsPort;
}

@Module({})
export class SystemModule {
    static register(options: SystemModuleOptions): DynamicModule {
        return {
            module: SystemModule,
            controllers: [SystemConfigController, SystemOperationsController],
            providers: [
                { provide: "COSMOS_SYSTEM_CONFIG", useValue: options.systemConfig },
                { provide: SYSTEM_OPERATIONS_PORT, useValue: options.operations },
            ],
        };
    }
}
