import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { WorkflowHostStore } from "../workflow/index.js";
import type { ContentCommands } from "./application/content-commands.js";
import type { ContentQuery } from "./application/content-query.js";
import type { ContentRebuild } from "./application/content-rebuild.js";
import type { MediaCleanupWorkflowControlService } from "./application/media-cleanup.js";
import type { ContentHttpPort } from "./ports/content-http.port.js";
import { CONTENT_HTTP_PORT, ContentController } from "./controller/content.controller.js";

export interface ContentModuleOptions {
    content: ContentHttpPort;
    contentQuery?: ContentQuery;
    contentCommands?: ContentCommands;
    contentRebuild?: ContentRebuild;
    mediaCleanupControl?: MediaCleanupWorkflowControlService;
    workflowStore?: WorkflowHostStore;
}

@Module({})
export class ContentModule {
    static register(options: ContentModuleOptions): DynamicModule {
        return {
            module: ContentModule,
            controllers: [ContentController],
            providers: [
                { provide: CONTENT_HTTP_PORT, useValue: options.content },
                { provide: "COSMOS_CONTENT_QUERY", useValue: options.contentQuery },
                { provide: "COSMOS_CONTENT_COMMANDS", useValue: options.contentCommands },
                { provide: "COSMOS_CONTENT_REBUILD", useValue: options.contentRebuild },
                { provide: "COSMOS_MEDIA_CLEANUP_CONTROL", useValue: options.mediaCleanupControl },
                { provide: "COSMOS_WORKFLOW_STORE", useValue: options.workflowStore },
            ],
        };
    }
}
