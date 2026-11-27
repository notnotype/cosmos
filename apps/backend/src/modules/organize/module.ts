import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { OrganizeHttpPort } from "./ports/organize-http.port.js";
import { ORGANIZE_HTTP_PORT, OrganizeController } from "./controller/organize.controller.js";

export interface OrganizeModuleOptions {
    organize: OrganizeHttpPort;
}

@Module({})
export class OrganizeModule {
    static register(options: OrganizeModuleOptions): DynamicModule {
        return {
            module: OrganizeModule,
            controllers: [OrganizeController],
            providers: [{ provide: ORGANIZE_HTTP_PORT, useValue: options.organize }],
        };
    }
}
