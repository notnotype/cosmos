import type {
    ConnectionInstance,
    ConnectionStatus,
    JobSnapshot,
    SourceConfigProbeCommand,
    SourceSnapshot,
} from "@cosmos/api-views";
import type { CollectionPlanWebhookEntryTarget } from "../adapters/webhook-entries-adapter.js";

export interface SourcesProbeRepositoryPort {
    getSource(sourceId: string): Promise<SourceSnapshot | null>;
    getConnection(connectionId: string): Promise<ConnectionInstance | null>;
    recordConnectionProbe(
        connectionId: string,
        result: {
            status: ConnectionStatus;
            account: string | null;
            lastError: string | null;
            checkedAt: string;
        },
    ): Promise<ConnectionInstance>;
    createProbeJob(input: { sourceId: string; idempotencyKey?: string }): Promise<JobSnapshot>;
    createConfigProbeJob(input: { command: SourceConfigProbeCommand; idempotencyKey?: string }): Promise<JobSnapshot>;
    createConnectionProbeJob(input: { connectionId: string; idempotencyKey?: string }): Promise<JobSnapshot>;
    getJob(jobId: string): Promise<JobSnapshot | null>;
}

export type CosmosRepository = SourcesProbeRepositoryPort;

export interface WebhookHookRepositoryPort {
    resolveCollectionPlanWebhookEntry(token: string): Promise<CollectionPlanWebhookEntryTarget | null>;
    verifyCollectionPlanWebhookCredential(secretRef: string, credential: string): Promise<boolean>;
}
