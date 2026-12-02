import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { createLogger, type Logger } from "@cosmos/logging";
import { resolveModelConfigurationTrust } from "./shared/http/index.js";
import { BoardModule } from "./modules/board/index.js";
import { CatalogModule } from "./modules/catalog/index.js";
import { ContentModule } from "./modules/content/index.js";
import { EntitiesModule } from "./modules/entities/index.js";
import { OrganizeModule } from "./modules/organize/index.js";
import { ModelConfigurationModule } from "./modules/provider/index.js";
import { SourcesModule } from "./modules/sources/index.js";
import { StoryModule } from "./modules/story/index.js";
import { SystemModule } from "./modules/system/index.js";
import { TopicsModule } from "./modules/topics/index.js";
import { WorkflowModule } from "./modules/workflow/index.js";
import { WorkspacesModule } from "./modules/workspaces/index.js";
import { createBackendCore, type BackendCore } from "./composition/core.js";
import { createBackendHttpPorts } from "./composition/http-ports.js";

export interface AppModuleBindings {
    core: BackendCore;
    logger?: Logger;
    env?: Record<string, string | undefined>;
}

export function createAppModuleImports(bindings: AppModuleBindings): DynamicModule[] {
    const { core, logger } = bindings;
    const env = bindings.env ?? process.env;
    const ports = createBackendHttpPorts(core);

    return [
        ModelConfigurationModule.register({
            trust: resolveModelConfigurationTrust({
                COSMOS_ALLOWED_ORIGIN: env.COSMOS_ALLOWED_ORIGIN,
                COSMOS_MODEL_CONFIGURATION_AUTHORITIES: env.COSMOS_MODEL_CONFIGURATION_AUTHORITIES,
            }),
            query: core.services.providerQuery,
            models: core.services.configuredModels,
            removals: core.services.providerRemovals,
            credentials: core.services.providerCredentials,
            discovery: core.services.providerDiscovery,
        }),
        CatalogModule.register({
            catalog: core.catalog,
        }),
        SystemModule.register({
            systemConfig: core.services.systemConfig,
            operations: ports.systemOperations,
        }),
        WorkflowModule.register({
            runs: ports.workflowRuns,
            workflowStore: core.workflowStore,
            workflowControl: core.services.ingestControl,
        }),
        SourcesModule.register({
            sources: ports.sources,
            connections: ports.connections,
            webhook: ports.webhook,
            catalog: core.catalog,
            workflowControl: core.services.ingestControl,
            logger,
        }),
        EntitiesModule.register({
            entities: ports.entities,
        }),
        OrganizeModule.register({
            organize: ports.organize,
        }),
        ContentModule.register({
            content: ports.content,
            contentQuery: core.services.contentQuery,
            contentCommands: core.services.contentCommands,
            contentRebuild: core.services.contentRebuild,
            mediaCleanupControl: core.services.mediaCleanupControl,
            workflowStore: core.workflowStore,
        }),
        BoardModule.register({
            board: ports.board,
        }),
        TopicsModule.register({
            topics: ports.topics,
        }),
        StoryModule.register({
            story: ports.story,
            storyAgentCandidates: core.services.storyAgentCandidates,
            storyAgentControl: core.services.storyAgentControl,
            storyDeepReadControl: core.services.storyDeepReadControl,
        }),
        WorkspacesModule.register(ports.workspaces),
    ];
}

export const cosmosLogger = createLogger({
    service: "cosmos-api",
    fileName: "api",
});
export const cosmosCore = createBackendCore({
    logger: cosmosLogger,
});
export const cosmosCatalog = cosmosCore.catalog;
export const cosmosWorkflowStore = cosmosCore.workflowStore;
export const cosmosIngestControl = cosmosCore.services.ingestControl;
export const cosmosContentRebuild = cosmosCore.services.contentRebuild;
export const cosmosContentQuery = cosmosCore.services.contentQuery;
export const cosmosContentCommands = cosmosCore.services.contentCommands;
export const cosmosSystemConfig = cosmosCore.services.systemConfig;
export const cosmosStoryAgentCandidates = cosmosCore.services.storyAgentCandidates;
export const cosmosStoryAgentControl = cosmosCore.services.storyAgentControl;
export const cosmosStoryDeepReadControl = cosmosCore.services.storyDeepReadControl;
export const cosmosWorkspaceSynthesisControl = cosmosCore.services.workspaceSynthesisControl;
export const cosmosMediaCleanupControl = cosmosCore.services.mediaCleanupControl;

@Module({
    imports: createAppModuleImports({
        core: cosmosCore,
        logger: cosmosLogger,
    }),
})
export class AppModule {
    static register(bindings: AppModuleBindings): DynamicModule {
        return {
            module: AppModule,
            imports: createAppModuleImports(bindings),
        };
    }
}
