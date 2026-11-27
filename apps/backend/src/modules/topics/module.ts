import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { TopicsHttpPort } from "./ports/topics-http.port.js";
import { TOPICS_HTTP_PORT, TopicsController } from "./controller/topics.controller.js";

export interface TopicsModuleOptions {
    topics: TopicsHttpPort;
}

@Module({})
export class TopicsModule {
    static register(options: TopicsModuleOptions): DynamicModule {
        return {
            module: TopicsModule,
            controllers: [TopicsController],
            providers: [{ provide: TOPICS_HTTP_PORT, useValue: options.topics }],
        };
    }
}
