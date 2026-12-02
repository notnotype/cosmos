import {
    createWorkspaceCommandSchema,
    listWorkspacesQuerySchema,
    replaceWorkspaceBindingsCommandSchema,
    updateWorkspaceCommandSchema,
    updateWorkspaceInteractionStateCommandSchema,
    workspaceGenerationRequestSchema,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const listWorkspacesQueryPipe = new SchemaPipe(listWorkspacesQuerySchema, { defaultValue: {} });
export const createWorkspacePipe = new SchemaPipe(createWorkspaceCommandSchema);
export const updateWorkspacePipe = new SchemaPipe(updateWorkspaceCommandSchema);
export const replaceWorkspaceBindingsPipe = new SchemaPipe(replaceWorkspaceBindingsCommandSchema);
export const updateWorkspaceInteractionStatePipe = new SchemaPipe(updateWorkspaceInteractionStateCommandSchema);
export const enqueueWorkspaceGenerationPipe = new SchemaPipe(workspaceGenerationRequestSchema, { defaultValue: {} });
