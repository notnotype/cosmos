import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { EntitiesHttpPort } from "./ports/entities-http.port.js";
import { ENTITIES_HTTP_PORT, EntitiesController } from "./controller/entities.controller.js";

export interface EntitiesModuleOptions {
    entities: EntitiesHttpPort;
}

@Module({})
export class EntitiesModule {
    static register(options: EntitiesModuleOptions): DynamicModule {
        return {
            module: EntitiesModule,
            controllers: [EntitiesController],
            providers: [{ provide: ENTITIES_HTTP_PORT, useValue: options.entities }],
        };
    }
}
