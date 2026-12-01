import { fixtureTimestamp, labConnections, textProp, optionProp, booleanProp } from "./shared";
import type { CollectionPlanSnapshot, ConnectionInstance, RunControlResult, RunSnapshot } from "@cosmos/api-views";
import { HttpCosmosClient } from "@cosmos/api-views";
import {ConnectionPanel} from "@/features/automation/view/connection-panel";
import {RunControl} from "@/features/automation/view/run-control";
import {RunHistory} from "@/features/automation/view/run-history";
import {StoragePanel} from "@/features/system/view/storage-panel";
import {CollectionPlanList} from "@/features/automation/view/collection-plan-list";
import type {LabProps} from "../types";

export function renderCollectionPlanListLab(props: LabProps) {
    const state = optionProp(props, "state", "configured", ["configured", "untimed", "empty", "disabled", "media-policy", "webhook"] as const);
    const grouped = booleanProp(props, "grouped", false);
    const plans: readonly CollectionPlanSnapshot[] = state === "empty"
        ? []
        : [{
            id: "plan:source-fixture",
            name: textProp(props, "sourceName", "Cosmos fixture"),
            sourceId: "source-fixture",
            sourceRevisionId: "source-fixture:1",
            connectionId: grouped ? "connection-fixture" : null,
            mediaPolicy: state === "media-policy"
                ? { images: "metadata_only", maxFileBytes: 2 * 1024 * 1024 }
                : null,
            overlapPolicy: "forbid",
            enabled: state !== "disabled" && booleanProp(props, "enabled", true),
            revisionId: "plan:source-fixture:1",
            scheduleIntervalMs: state === "untimed" ? null : 1_800_000,
            webhook: state === "webhook"
                ? { entryPath: "/hooks/collection-plans/fixture-entry", credentialConfigured: true }
                : null,
            lastRunAt: null,
            lastError: state === "disabled" ? "Fixture plan disabled" : null,
            createdAt: fixtureTimestamp,
            updatedAt: fixtureTimestamp,
        }];
    return (
        <CollectionPlanList
            onRun={async () => undefined}
            onToggleActivation={async () => undefined}
            onSaveMediaPolicy={async () => undefined}
            onSaveKnowledgePolicy={async () => undefined}
            onRotateWebhookEntry={async () => ({
                planId: "plan:source-fixture",
                entryPath: "/hooks/collection-plans/fixture-entry",
                credential: "fixture-credential-shown-once",
            })}
            onRevokeWebhookEntry={async () => undefined}
            plans={plans}
            connections={grouped ? labConnections : []}
        />
    );
}

export function renderRunControlLab(props: LabProps) {
    const status = optionProp(props, "status", "failed", ["queued", "running", "succeeded", "failed", "cancelled"] as const);
    const run: RunSnapshot = {
        id: "run-fixture",
        sourceId: "source-fixture",
        triggerKind: "manual",
        status,
        createdAt: fixtureTimestamp,
        startedAt: status === "queued" ? null : fixtureTimestamp,
        finishedAt: status === "succeeded" || status === "failed" || status === "cancelled" ? fixtureTimestamp : null,
        itemCount: 0,
        createdEntryCount: 0,
        revisedEntryCount: 0,
        error: status === "failed" ? "Fixture failure" : null,
    };
    const result: RunControlResult | null = status === "cancelled"
        ? { action: "cancelled", run, reuse: "已入库内容保留不回滚。", sideEffects: "取消是终态，不再产生新副作用。" }
        : null;
    return (
        <RunControl
            run={run}
            result={result}
            onCancel={async () => undefined}
            onRecover={async () => undefined}
            onRerun={async () => undefined}
        />
    );
}

const runHistoryLabRuns: readonly RunSnapshot[] = [
    {
        id: "run-failed",
        sourceId: "source-a",
        triggerKind: "manual",
        status: "failed",
        createdAt: "2026-09-10T08:00:00.000Z",
        startedAt: "2026-09-10T08:00:01.000Z",
        finishedAt: "2026-09-10T08:00:02.000Z",
        itemCount: 0,
        createdEntryCount: 0,
        revisedEntryCount: 0,
        error: "Fixture failure",
    },
    {
        id: "run-running",
        sourceId: "source-b",
        triggerKind: "schedule",
        status: "running",
        createdAt: "2026-09-10T09:00:00.000Z",
        startedAt: "2026-09-10T09:00:01.000Z",
        finishedAt: null,
        itemCount: 3,
        createdEntryCount: 3,
        revisedEntryCount: 0,
        error: null,
    },
];

const runHistoryLabClient = {
    listRuns: async () => runHistoryLabRuns,
    cancelRun: async () => ({ action: "cancelled", run: runHistoryLabRuns[1], reuse: "已入库内容保留。", sideEffects: "取消是终态。" }),
    recoverRun: async () => ({ action: "recovered", run: runHistoryLabRuns[1], reuse: "复用已持久化进度。", sideEffects: "从安全步骤续跑。" }),
    rerunRun: async () => ({ action: "rerun", run: runHistoryLabRuns[0], reuse: "复用已入库内容。", sideEffects: "从当前 checkpoint 重新抓取。" }),
} as unknown as HttpCosmosClient;

export function renderRunHistoryLab(props: LabProps) {
    const state = optionProp(props, "state", "populated", ["populated", "empty"] as const);
    const client = state === "empty"
        ? ({ listRuns: async () => [] } as unknown as HttpCosmosClient)
        : runHistoryLabClient;
    return <RunHistory client={client} />;
}

const connectionLabConnections: readonly ConnectionInstance[] = [
    {
        id: "connection-bilibili",
        name: "我的 Bilibili 主账号",
        connectorId: "bilibili",
        account: "example",
        scopeJson: '{"read":true,"comment":false}',
        configJson: '{"profile":"chrome-main"}',
        status: "active",
        secretRef: "secret:connection-bilibili",
        lastError: null,
        lastCheckedAt: "2026-09-10T08:05:00.000Z",
        modelId: null,
        version: 1,
        createdAt: "2026-09-10T08:00:00.000Z",
        updatedAt: "2026-09-10T08:00:00.000Z",
    },
    {
        id: "connection-lab-expired",
        name: "示例站登录态",
        connectorId: "imap",
        account: null,
        scopeJson: null,
        configJson: null,
        status: "error",
        secretRef: null,
        lastError: "登录态已过期",
        lastCheckedAt: null,
        modelId: null,
        version: 2,
        createdAt: "2026-09-10T08:00:00.000Z",
        updatedAt: "2026-09-10T08:00:00.000Z",
    },
];

const connectionLabClient = {
    listConnections: async () => connectionLabConnections,
    createConnection: async () => connectionLabConnections[0],
    deleteConnection: async () => ({ ok: true, id: "connection-bilibili", action: "connection.deleted" }),
    updateConnection: async (
        connectionId: string,
        input: { status?: ConnectionInstance["status"]; lastError?: string | null },
    ) => ({
        ...(connectionLabConnections.find((item) => item.id === connectionId)
            ?? connectionLabConnections[0]),
        ...(input.status === undefined ? {} : { status: input.status }),
        ...(input.lastError === undefined ? {} : { lastError: input.lastError }),
    }),
    // 登录探测按声明出现（Proposal connection-login-lifecycle-v1 决定 2）：夹具只声明
    // bilibili 支持探测，探测本身返回一条「已登录」的固定结论。
    listSourceDefinitions: async () => [
        {
            id: "bilibili",
            version: 1,
            ref: "source.bilibili@1",
            provider: "cosmos",
            connectorId: "bilibili",
            displayName: "Bilibili",
            description: null,
            manifestHash: { algorithm: "builtin", value: "builtin:source.bilibili@1" },
            status: "enabled",
            operationIds: ["fetch"],
            capabilities: ["source:read"],
            configurationSchema: { id: "c", version: 1, hash: { algorithm: "builtin", value: "c" } },
            auth: { kind: "external", label: "OpenCLI 浏览器登录态", secretRefRequired: false, probeSupported: true },
            operations: [],
        },
    ],
    createConnectionProbe: async () => connectionProbeJob("succeeded"),
    getConnectionProbe: async () => connectionProbeJob("succeeded"),
} as unknown as HttpCosmosClient;

/** 连接探测 Job 的夹具：终态 + 一条「已登录」结论。 */
function connectionProbeJob(status: "queued" | "succeeded") {
    return {
        id: "job-connection-probe",
        kind: "connection-probe" as const,
        sourceId: null,
        runId: null,
        status,
        attempts: 1,
        maxAttempts: 3,
        errorCode: null,
        error: null,
        createdAt: fixtureTimestamp,
        updatedAt: fixtureTimestamp,
        result: status === "succeeded"
            ? {
                connectionId: "connection-bilibili",
                outcome: "active" as const,
                account: "example",
                reason: null,
                checkedAt: fixtureTimestamp,
            }
            : null,
    };
}

export function renderConnectionPanelLab(props: LabProps) {
    const state = optionProp(props, "state", "populated", ["populated", "empty"] as const);
    const client = state === "empty"
        ? ({
            listConnections: async () => [],
            listSourceDefinitions: async () => [],
        } as unknown as HttpCosmosClient)
        : connectionLabClient;
    return <ConnectionPanel client={client} />;
}

const storagePanelLabClient = {
    storageStats: async () => ({
        databaseBytes: 12_345_678,
        blobBytes: 4_194_304,
        blobFileCount: 12,
        artifactBytes: 0,
        cacheBytes: 1024,
        logBytes: 2048,
        secretBytes: 0,
        categories: { raw: 16_539_982, user: 12_345_678, rebuildable: 3072, cleanable: 4_194_304 },
        snapshotAt: "2026-09-10T08:00:00.000Z",
    }),
    listBackups: async () => [{
        id: "backup-2026-09-10.sqlite",
        name: "backup-2026-09-10.sqlite",
        byteSize: 12_345_678,
        createdAt: "2026-09-10T08:00:00.000Z",
    }],
    createBackup: async () => ({
        id: "backup-new.sqlite",
        name: "backup-new.sqlite",
        byteSize: 12_345_678,
        createdAt: "2026-09-10T08:00:00.000Z",
    }),
    restoreBackup: async () => ({ ok: true, id: "backup-new.sqlite", action: "backup.restored" }),
    exportUserData: async () => ({
        schemaVersion: 1,
        exportedAt: "2026-09-10T08:00:00.000Z",
        counts: {
            labels: 1,
            collections: 0,
            favorites: 0,
            annotations: 0,
            savedViews: 0,
            boards: 0,
            spotlightPlacements: 0,
            targets: 1,
        },
        data: {
            labels: [{
                id: "label-lab",
                name: "关注",
                createdAt: "2026-09-10T08:00:00.000Z",
                updatedAt: "2026-09-10T08:00:00.000Z",
                assignedStories: [{ id: "story-lab", title: "示例 Story" }],
                assignedEntries: [],
                assignedTopics: [],
            }],
            collections: [],
            favorites: [],
            annotations: [],
            savedViews: [],
            boards: [],
            spotlightPlacements: [],
            targets: [{ targetType: "story", targetId: "story-lab", title: "示例 Story", webUrl: null }],
        },
    }),
    listConnectorStateNamespaces: async () => [
        {
            namespace: "plan:source-lab",
            keyCount: 1,
            planId: "plan:source-lab",
            sourceId: "source-lab",
            connectionId: null,
            unattributed: false,
        },
        {
            namespace: "other-namespace",
            keyCount: 1,
            planId: null,
            sourceId: null,
            connectionId: null,
            unattributed: true,
        },
    ],
    exportConnectorState: async () => ({
        schemaVersion: 1,
        exportedAt: "2026-09-10T08:00:00.000Z",
        scope: { kind: "attributed", value: null },
        counts: { namespaces: 1, keys: 1 },
        namespaces: [{
            namespace: "plan:source-lab",
            owner: { planId: "plan:source-lab", sourceId: "source-lab", connectionId: null },
            entries: [{
                key: "http-cache",
                value: { etag: 'W/"lab"' },
                version: 1,
                updatedAt: "2026-09-10T08:00:00.000Z",
            }],
        }],
    }),
    importConnectorState: async () => ({
        mode: "skip-existing",
        namespaces: 1,
        created: 1,
        overwritten: 0,
        skipped: 0,
    }),
} as unknown as HttpCosmosClient;

export function renderStoragePanelLab() {
    return <StoragePanel client={storagePanelLabClient} />;
}

