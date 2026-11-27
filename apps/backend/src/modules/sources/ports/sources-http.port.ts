import type {
    CollectionPlanSnapshot,
    CollectionPlanWebhookEntry,
    ConnectionInstance,
    ConnectorStateExport,
    ConnectorStateExportScope,
    ConnectorStateImportCommand,
    ConnectorStateImportResult,
    ConnectorStateNamespaceSummary,
    CreateConnectionCommand,
    CreateSourceCommand,
    IngestTriggerKind,
    JobSnapshot,
    RunSnapshot,
    SourceConfigProbeCommand,
    SourceSnapshot,
    UpdateCollectionPlanCommand,
    UpdateConnectionCommand,
    UpdateSourceCommand,
} from "@cosmos/api-views";

export interface SourcesHttpPort {
    listSources(): Promise<readonly SourceSnapshot[]>;
    getSource(sourceId: string): Promise<SourceSnapshot | null>;
    createSource(input: CreateSourceCommand): Promise<SourceSnapshot>;
    updateSource(sourceId: string, input: UpdateSourceCommand): Promise<SourceSnapshot>;
    deleteSource(input: {
        sourceId: string;
        baseRevisionId: string;
        idempotencyKey: string;
        actor: string | null;
        reason: string | null;
    }): Promise<SourceSnapshot>;
    getConnection(connectionId: string): Promise<ConnectionInstance | null>;
    createProbeJob(input: { sourceId: string; idempotencyKey?: string }): Promise<JobSnapshot>;
    createConfigProbeJob(input: { command: SourceConfigProbeCommand; idempotencyKey?: string }): Promise<JobSnapshot>;
    getJob(jobId: string): Promise<JobSnapshot | null>;
    createQueuedRun(input: {
        sourceId: string;
        triggerKind: IngestTriggerKind;
        idempotencyKey?: string;
    }): Promise<RunSnapshot>;
    listCollectionPlans(): Promise<readonly CollectionPlanSnapshot[]>;
    getCollectionPlan(planId: string): Promise<CollectionPlanSnapshot | null>;
    updateCollectionPlan(planId: string, input: UpdateCollectionPlanCommand): Promise<CollectionPlanSnapshot>;
    rotateCollectionPlanWebhookEntry(planId: string): Promise<CollectionPlanWebhookEntry>;
    revokeCollectionPlanWebhookEntry(planId: string): Promise<CollectionPlanSnapshot>;
}

export interface ConnectionsHttpPort {
    listConnections(): Promise<readonly ConnectionInstance[]>;
    getConnection(connectionId: string): Promise<ConnectionInstance | null>;
    createConnection(input: CreateConnectionCommand): Promise<ConnectionInstance>;
    updateConnection(connectionId: string, input: UpdateConnectionCommand): Promise<ConnectionInstance>;
    deleteConnection(connectionId: string): Promise<boolean>;
    createConnectionProbeJob(input: { connectionId: string; idempotencyKey?: string }): Promise<JobSnapshot>;
    getJob(jobId: string): Promise<JobSnapshot | null>;
    listConnectorStateNamespaces(): Promise<readonly ConnectorStateNamespaceSummary[]>;
    exportConnectorState(scope: ConnectorStateExportScope): Promise<ConnectorStateExport>;
    importConnectorState(command: ConnectorStateImportCommand): Promise<ConnectorStateImportResult>;
}
