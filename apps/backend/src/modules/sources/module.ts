import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { Logger } from "@cosmos/logging";
import type { CatalogPort } from "../catalog/index.js";
import type { IngestWorkflowControlService } from "../workflow/index.js";
import { SourceProbeService } from "./application/source-probe.service.js";
import type { ConnectionsHttpPort, SourcesHttpPort } from "./ports/sources-http.port.js";
import type { WebhookHookRepositoryPort } from "./ports/sources-probe.port.js";
import { CONNECTIONS_HTTP_PORT, ConnectionsController } from "./controller/connections.controller.js";
import { HookController, SOURCES_WEBHOOK_PORT } from "./controller/hook.controller.js";
import { SOURCES_HTTP_PORT, SourcesController } from "./controller/sources.controller.js";

export interface SourcesModuleOptions {
    sources: SourcesHttpPort;
    connections: ConnectionsHttpPort;
    webhook: WebhookHookRepositoryPort;
    catalog: CatalogPort;
    workflowControl?: IngestWorkflowControlService;
    logger?: Logger;
}

@Module({})
export class SourcesModule {
    static register(options: SourcesModuleOptions): DynamicModule {
        return {
            module: SourcesModule,
            controllers: [SourcesController, ConnectionsController, HookController],
            providers: [
                { provide: SOURCES_HTTP_PORT, useValue: options.sources },
                { provide: CONNECTIONS_HTTP_PORT, useValue: options.connections },
                { provide: SOURCES_WEBHOOK_PORT, useValue: options.webhook },
                { provide: "COSMOS_CATALOG", useValue: options.catalog },
                { provide: "COSMOS_WORKFLOW_CONTROL", useValue: options.workflowControl },
                { provide: "COSMOS_LOGGER", useValue: options.logger },
                SourceProbeService,
            ],
        };
    }
}
