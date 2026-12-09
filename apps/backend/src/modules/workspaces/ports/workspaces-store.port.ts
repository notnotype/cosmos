import type {
    CreateWorkspaceCommand,
    ListWorkspacesQuery,
    ReplaceWorkspaceBindingsCommand,
    UpdateWorkspaceCommand,
    UpdateWorkspaceInteractionStateCommand,
    WorkspaceBindingTargetType,
    WorkspaceCommandAck,
    WorkspaceDetail,
    WorkspaceFreshness,
    WorkspaceGeneration,
    WorkspaceGenerationRequest,
    WorkspaceInteractionState,
    WorkspaceKind,
    WorkspaceList,
    WorkspaceRenderMode,
    WorkspaceRevisionDetail,
} from "@cosmos/api-views";
import type {
    CreateWorkflowEnvelopeInput,
    HostActionExecutionFence,
    WorkflowEnvelope,
} from "../../workflow/index.js";

export const WORKSPACES_HTTP_PORT = Symbol("WORKSPACES_HTTP_PORT");

export interface WorkspaceBindingDisplayMeta {
    title: string | null;
    available: boolean;
}

export interface WorkspaceBindingTargetResolverPort {
    resolveCanonicalTarget(targetType: WorkspaceBindingTargetType, targetId: string): Promise<string>;
    resolveBindingDisplayMetadata(
        bindings: readonly { targetType: WorkspaceBindingTargetType; targetId: string }[],
    ): Promise<Map<string, WorkspaceBindingDisplayMeta>>;
    expandBindingStoryIds(
        bindings: readonly { targetType: WorkspaceBindingTargetType; targetId: string; isPrimaryAnchor: boolean }[],
        limit: number,
    ): Promise<string[]>;
}

export interface WorkspaceStorySnapshot {
    storyId: string;
    storyRevisionId: string;
    title: string;
    sources: readonly { entryId: string; entryRevisionId: string; representationVersion?: number }[];
}

export interface WorkspaceStoryReaderPort {
    readStory(storyId: string): Promise<WorkspaceStorySnapshot | null>;
}

export interface WorkspaceScheduledRefreshTarget {
    workspaceId: string;
    intervalMs: number;
    onlyWhenStale: boolean;
    freshness: WorkspaceFreshness;
    hasActiveRun: boolean;
    bindingCount: number;
    lastRunAt: string | null;
}

export interface WorkspacesStorePort {
    listWorkspaces(query?: ListWorkspacesQuery): Promise<WorkspaceList>;
    getWorkspace(workspaceId: string): Promise<WorkspaceDetail>;
    createWorkspace(input: CreateWorkspaceCommand): Promise<WorkspaceDetail>;
    updateWorkspace(workspaceId: string, input: UpdateWorkspaceCommand): Promise<WorkspaceDetail>;
    deleteWorkspace(workspaceId: string): Promise<WorkspaceCommandAck>;
    replaceWorkspaceBindings(
        workspaceId: string,
        input: ReplaceWorkspaceBindingsCommand,
    ): Promise<WorkspaceDetail>;
    updateInteractionState(
        workspaceId: string,
        input: UpdateWorkspaceInteractionStateCommand,
    ): Promise<WorkspaceInteractionState>;
    listScheduledRefreshTargets(): Promise<readonly WorkspaceScheduledRefreshTarget[]>;
}

export interface EnqueueWorkspaceSynthesisInput extends CreateWorkflowEnvelopeInput {
    workspaceId: string;
    requestHash: string;
}

export interface PublishWorkspaceRevisionInput {
    workflowRunId: string;
    fence: HostActionExecutionFence;
    renderMode?: WorkspaceRenderMode;
    headline: string;
    sections?: unknown;
    customPage?: unknown;
    producerVersion: string;
    provider: string;
    model: string;
    usage?: unknown;
    cost?: unknown;
}

export interface WorkspacePreparationSnapshot {
    id: string;
    title: string;
    description: string;
    kind: WorkspaceKind;
    bindings: readonly { targetType: WorkspaceBindingTargetType; targetId: string; isPrimaryAnchor: boolean }[];
}

export interface WorkspaceSynthesisStorePort {
    findWorkspaceGenerationRequest(
        idempotencyKey: string,
    ): Promise<{ workspaceId: string; requestHash: string; run: WorkflowEnvelope } | null>;
    readWorkspaceForPreparation(workspaceId: string): Promise<WorkspacePreparationSnapshot | null>;
    enqueueWorkspaceSynthesis(
        input: EnqueueWorkspaceSynthesisInput,
    ): Promise<{ run: WorkflowEnvelope; workspaceId: string; reused: boolean }>;
    publishWorkspaceRevision(input: PublishWorkspaceRevisionInput): Promise<WorkspaceRevisionDetail>;
    cancelWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkflowEnvelope>;
    getWorkspaceGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration>;
    findWorkspaceRevisionByRun(
        runId: string,
    ): Promise<{ workspaceId: string; revision: WorkspaceRevisionDetail } | null>;
    getWorkspaceRevision(workspaceId: string, revision: number): Promise<WorkspaceRevisionDetail>;
    getWorkspaceWorkflowFailureCode?(runId: string): Promise<string | null>;
}

export interface WorkspacesHttpPort {
    listWorkspaces(query?: ListWorkspacesQuery): Promise<WorkspaceList>;
    createWorkspace(input: CreateWorkspaceCommand): Promise<WorkspaceDetail>;
    getWorkspace(workspaceId: string): Promise<WorkspaceDetail>;
    updateWorkspace(workspaceId: string, input: UpdateWorkspaceCommand): Promise<WorkspaceDetail>;
    deleteWorkspace(workspaceId: string): Promise<WorkspaceCommandAck>;
    replaceWorkspaceBindings(
        workspaceId: string,
        input: ReplaceWorkspaceBindingsCommand,
    ): Promise<WorkspaceDetail>;
    updateInteractionState(
        workspaceId: string,
        input: UpdateWorkspaceInteractionStateCommand,
    ): Promise<WorkspaceInteractionState>;
    enqueueGeneration(
        workspaceId: string,
        input: WorkspaceGenerationRequest,
        idempotencyKey: string,
    ): Promise<WorkspaceGeneration>;
    getGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration>;
    cancelGeneration(workspaceId: string, runId: string): Promise<WorkspaceGeneration>;
    getRevision(workspaceId: string, revision: number): Promise<WorkspaceRevisionDetail>;
}
