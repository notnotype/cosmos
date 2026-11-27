import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { WorkflowHostStore } from "./application/workflow-host.js";
import type { IngestWorkflowControlService } from "./application/workflow-control.js";
import type { WorkflowRunsHttpPort } from "./ports/workflow-http.port.js";
import { WORKFLOW_RUNS_HTTP_PORT, WorkflowController } from "./controller/workflow.controller.js";

export interface WorkflowModuleOptions {
    runs: WorkflowRunsHttpPort;
    workflowStore?: WorkflowHostStore;
    workflowControl?: IngestWorkflowControlService;
}

@Module({})
export class WorkflowModule {
    static register(options: WorkflowModuleOptions): DynamicModule {
        return {
            module: WorkflowModule,
            controllers: [WorkflowController],
            providers: [
                { provide: WORKFLOW_RUNS_HTTP_PORT, useValue: options.runs },
                { provide: "COSMOS_WORKFLOW_STORE", useValue: options.workflowStore },
                { provide: "COSMOS_WORKFLOW_CONTROL", useValue: options.workflowControl },
            ],
        };
    }
}
