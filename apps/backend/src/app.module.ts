import { Module } from "@nestjs/common";
import { createLogger } from "@cosmos/logging";
import { resolveModelConfigurationTrust } from "./shared/http/index.js";
import { ModelConfigurationModule } from "./modules/provider/index.js";
import { HookController, SourceProbeService } from "./modules/sources/index.js";
import { StoryDeepReadController } from "./modules/story/index.js";
import { SystemConfigController } from "./modules/system/index.js";
import { AppController } from "./app.controller.js";
import { createBackendCore } from "./composition/core.js";
import { PrismaCosmosRepository } from "./composition/prisma-cosmos-repository.js";

export const cosmosLogger = createLogger({
    service: "cosmos-api",
    fileName: "api",
});
export const cosmosCore = createBackendCore({
    logger: cosmosLogger,
});
export const cosmosCatalog = cosmosCore.catalog;
export const cosmosRepository = new PrismaCosmosRepository(cosmosCore);
export const cosmosWorkflowStore = cosmosCore.workflowStore;
export const cosmosIngestControl = cosmosCore.services.ingestControl;
export const cosmosContentRebuild = cosmosCore.services.contentRebuild;
export const cosmosContentQuery = cosmosCore.services.contentQuery;
export const cosmosContentCommands = cosmosCore.services.contentCommands;
export const cosmosSystemConfig = cosmosCore.services.systemConfig;
export const cosmosStoryAgentCandidates = cosmosCore.services.storyAgentCandidates;
export const cosmosStoryAgentControl = cosmosCore.services.storyAgentControl;
export const cosmosStoryDeepReadControl = cosmosCore.services.storyDeepReadControl;
export const cosmosMediaCleanupControl = cosmosCore.services.mediaCleanupControl;

@Module({
    imports: [
        ModelConfigurationModule.register({
            trust: resolveModelConfigurationTrust({
                COSMOS_ALLOWED_ORIGIN: process.env.COSMOS_ALLOWED_ORIGIN,
                COSMOS_MODEL_CONFIGURATION_AUTHORITIES: process.env.COSMOS_MODEL_CONFIGURATION_AUTHORITIES,
            }),
            query: cosmosCore.services.providerQuery,
            models: cosmosCore.services.configuredModels,
            removals: cosmosCore.services.providerRemovals,
            credentials: cosmosCore.services.providerCredentials,
            discovery: cosmosCore.services.providerDiscovery,
        }),
    ],
    controllers: [AppController, HookController, SystemConfigController, StoryDeepReadController],
    providers: [
        { provide: "COSMOS_STORY_DEEP_READ_CONTROL", useValue: cosmosStoryDeepReadControl },
        { provide: "COSMOS_SYSTEM_CONFIG", useValue: cosmosSystemConfig },
        { provide: "COSMOS_PRODUCT_PORT", useValue: cosmosRepository },
        { provide: "COSMOS_LOGGER", useValue: cosmosLogger },
        { provide: "COSMOS_CATALOG", useValue: cosmosCatalog },
        { provide: "COSMOS_WORKFLOW_CONTROL", useValue: cosmosIngestControl },
        { provide: "COSMOS_WORKFLOW_STORE", useValue: cosmosWorkflowStore },
        { provide: "COSMOS_MEDIA_CLEANUP_CONTROL", useValue: cosmosMediaCleanupControl },
        { provide: "COSMOS_CONTENT_QUERY", useValue: cosmosContentQuery },
        { provide: "COSMOS_CONTENT_COMMANDS", useValue: cosmosContentCommands },
        { provide: "COSMOS_STORY_AGENT_CANDIDATES", useValue: cosmosStoryAgentCandidates },
        { provide: "COSMOS_CONTENT_REBUILD", useValue: cosmosContentRebuild },
        { provide: "COSMOS_STORY_AGENT_WORKFLOW_CONTROL", useValue: cosmosStoryAgentControl },
        SourceProbeService,
    ],
})
export class AppModule {}
