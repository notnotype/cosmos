import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { CatalogPort } from "./application/catalog.js";
import { CATALOG_PORT, CatalogController } from "./controller/catalog.controller.js";

export interface CatalogModuleOptions {
    catalog: CatalogPort;
}

@Module({})
export class CatalogModule {
    static register(options: CatalogModuleOptions): DynamicModule {
        return {
            module: CatalogModule,
            controllers: [CatalogController],
            providers: [{ provide: CATALOG_PORT, useValue: options.catalog }],
        };
    }
}
