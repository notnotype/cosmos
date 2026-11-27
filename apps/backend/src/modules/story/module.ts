import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { StoryAgentCandidates } from "./application/story-agent-candidates.js";
import type { StoryAgentWorkflowControl } from "./application/story-agent-workflow-control.js";
import type { StoryHttpPort } from "./ports/story-http.port.js";
import { STORY_HTTP_PORT, StoryController } from "./controller/story.controller.js";
import { StoryDeepReadController, type StoryDeepReadControl } from "./controller/story-deep-read.controller.js";

export interface StoryModuleOptions {
    story: StoryHttpPort;
    storyAgentCandidates?: StoryAgentCandidates;
    storyAgentControl?: StoryAgentWorkflowControl;
    storyDeepReadControl: StoryDeepReadControl;
}

@Module({})
export class StoryModule {
    static register(options: StoryModuleOptions): DynamicModule {
        return {
            module: StoryModule,
            controllers: [StoryController, StoryDeepReadController],
            providers: [
                { provide: STORY_HTTP_PORT, useValue: options.story },
                { provide: "COSMOS_STORY_AGENT_CANDIDATES", useValue: options.storyAgentCandidates },
                { provide: "COSMOS_STORY_AGENT_WORKFLOW_CONTROL", useValue: options.storyAgentControl },
                { provide: "COSMOS_STORY_DEEP_READ_CONTROL", useValue: options.storyDeepReadControl },
            ],
        };
    }
}
