import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import { WorkspacesController } from "./controller/workspaces.controller.js";
import {
    WORKSPACES_HTTP_PORT,
    type WorkspacesHttpPort,
    type WorkspacesStorePort,
} from "./ports/workspaces-store.port.js";
import type { WorkspaceSynthesisWorkflowControl } from "./application/workspace-synthesis-workflow-control.js";

export function createWorkspacesHttpPort(
    store: WorkspacesStorePort,
    control: Pick<
        WorkspaceSynthesisWorkflowControl,
        "enqueueWorkspaceGeneration" | "getWorkspaceGeneration" | "cancelWorkspaceGeneration" | "getWorkspaceRevision"
    >,
): WorkspacesHttpPort {
    return {
        listWorkspaces: (query) => store.listWorkspaces(query),
        createWorkspace: (input) => store.createWorkspace(input),
        getWorkspace: (workspaceId) => store.getWorkspace(workspaceId),
        updateWorkspace: (workspaceId, input) => store.updateWorkspace(workspaceId, input),
        deleteWorkspace: (workspaceId) => store.deleteWorkspace(workspaceId),
        replaceWorkspaceBindings: (workspaceId, input) => store.replaceWorkspaceBindings(workspaceId, input),
        updateInteractionState: (workspaceId, input) => store.updateInteractionState(workspaceId, input),
        enqueueGeneration: (workspaceId, input, idempotencyKey) =>
            control.enqueueWorkspaceGeneration({ ...input, workspaceId, idempotencyKey }),
        getGeneration: (workspaceId, runId) => control.getWorkspaceGeneration(workspaceId, runId),
        cancelGeneration: (workspaceId, runId) => control.cancelWorkspaceGeneration(workspaceId, runId),
        getRevision: (workspaceId, revision) => control.getWorkspaceRevision(workspaceId, revision),
    };
}

@Module({})
export class WorkspacesModule {
    static register(port: WorkspacesHttpPort): DynamicModule {
        return {
            module: WorkspacesModule,
            controllers: [WorkspacesController],
            providers: [{ provide: WORKSPACES_HTTP_PORT, useValue: port }],
        };
    }
}
