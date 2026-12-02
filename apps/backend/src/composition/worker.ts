import { hostname } from "node:os";
import { createLogger } from "@cosmos/logging";
import { createBuiltInConnectorRegistry } from "@cosmos/plugin-collectors";
import type { ConnectorStateHandle, LoggerPort, SourceExecutionSnapshot } from "@cosmos/plugin-sdk";
import type { CatalogPort } from "../modules/catalog/index.js";
import { PrismaAgentModelResolver } from "../modules/agent/index.js";
import {
    createMediaAcquirer,
    createMediaCleanupActions,
    createMediaCleanupWorkflowDefinition,
    parseAllowedHosts,
} from "../modules/content/index.js";
import {
    ConnectionProbeService,
    ConnectorProbeService,
    SourceConfigProbeService,
    type ConnectorStateStorePort,
} from "../modules/sources/index.js";
import {
    createStoryAgentSaveAction,
    createStoryAgentWorkflowDefinition,
    createStoryDeepReadPublishAction,
    createStoryDeepReadWorkflowDefinition,
} from "../modules/story/index.js";
import {
    createWorkspaceArtifactPublishAction,
    createWorkspaceSynthesisWorkflowDefinition,
} from "../modules/workspaces/index.js";
import { IngestWorkflowControlService } from "../modules/workflow/index.js";
import { createWorkerAgentInvocationV2Action } from "../worker/agent-action-v2.js";
import { createWorkerAdminServer, type ComponentHealth, type WorkerAdminServer } from "../worker/admin/index.js";
import { parseWorkerRuntimeConfig } from "../worker/config.js";
import { IngestionService } from "../worker/ingestion-service.js";
import { IngestionWorker } from "../worker/ingestion-worker.js";
import { createProxyFetch, describeProxyConfig } from "../worker/proxy-fetch.js";
import { WorkerRuntime } from "../worker/runtime.js";
import { createScheduleQueue } from "../worker/scheduling.js";
import { createWorkflowHost } from "../worker/workflow-host.js";
import { createIngestActions, createIngestWorkflowDefinition } from "../worker/workflow-ingest.js";
import { createBackendCore } from "./core.js";
import { PrismaCosmosRepository } from "./prisma-cosmos-repository.js";

async function resolveConnectorStateHandle(
    store: ConnectorStateStorePort,
    catalog: CatalogPort,
    source: SourceExecutionSnapshot,
    logger: LoggerPort,
): Promise<ConnectorStateHandle | undefined> {
    const definition = catalog.getSourceDefinitionByRef(source.sourceDefinitionRef);
    const namespace = definition?.operations
        .find((operation) => operation.operationId === source.operationId)
        ?.stateStoreNamespace;
    if (!namespace) {
        return undefined;
    }
    const resolved = namespace.replaceAll("{id}", source.planId);
    // 登记是尽力而为的元数据：失败或与别的计划冲突都只记日志。状态写入本来就允许
    // 降级（连接器把 CAS 冲突吞成一条调试日志），不该因为归属登记让采集失败。
    try {
        const registration = await store.registerNamespace(resolved, { planId: source.planId });
        if (registration === "conflict") {
            logger.debug("connector.state.owner_conflict", {
                namespace: resolved,
                planId: source.planId,
            });
        }
    } catch (error) {
        logger.debug("connector.state.registration_skipped", {
            namespace: resolved,
            planId: source.planId,
            reason: error instanceof Error ? error.name : "unknown",
        });
    }
    return {
        get: (key) => store.getState(resolved, key),
        put: (key, value, expectedVersion) => store.putState(resolved, key, value, expectedVersion),
    };
}

function workerComponent(status: ComponentHealth["status"], checkedAt: string): ComponentHealth {
    return { status, checkedAt };
}

function toWorkerComponentHealth(status: string, checkedAt: string): ComponentHealth {
    return workerComponent(
        status === "ready" ? "ready" : status === "failed" ? "unavailable" : "unknown",
        checkedAt,
    );
}

/**
 * 方案 A Worker 组合根：
 * 复用 `createBackendCore()` 构造的单一核心实例，再装配连接器插件、媒体执行器、
 * 独立 Worker Admin、Workflow Host 与 Agent Action。
 */
export async function runBackendWorker(): Promise<void> {
    const config = parseWorkerRuntimeConfig();
    const instanceId = `${hostname()}:${process.pid}`;
    const logger = createLogger({
        service: "cosmos-worker",
        fileName: "worker",
        instanceId,
    });
    const core = createBackendCore({ logger });
    const repository = new PrismaCosmosRepository(core);
    const { catalog } = core;

    const proxyConfig = describeProxyConfig(process.env);
    if (proxyConfig.enabled) {
        logger.info("network.proxy.enabled", { proxyHost: proxyConfig.proxyHost });
    }
    const connectors = createBuiltInConnectorRegistry({
        workspaceRoot: process.env.COSMOS_WORKSPACE_ROOT ?? process.cwd(),
        logger,
        fetch: createProxyFetch(),
    });
    const connectorStateStore = core.adapters.connectorStateStore;
    const mediaAcquirer = createMediaAcquirer({
        fetch: createProxyFetch(),
        allowedHosts: parseAllowedHosts(process.env.COSMOS_MEDIA_ALLOWED_HOSTS),
        logger,
    });
    let workerAdminServer: WorkerAdminServer | null = null;
    let runtime: WorkerRuntime | null = null;

    const heartbeat = async (status: "starting" | "ready" | "stopped"): Promise<void> => {
        await repository.touchWorkerHeartbeat({
            instanceId,
            status,
            version: config.version,
        });
        workerAdminServer?.service.markHeartbeat();
    };

    try {
        await core.initialize();
        await heartbeat("starting");
        const ingestion = new IngestionService(
            repository,
            (source) => connectors.resolve(source),
            logger,
            mediaAcquirer,
            core.storage.blobs,
        );
        const probe = new ConnectorProbeService(
            repository,
            (source) => connectors.resolve(source),
            undefined,
            logger,
        );
        const configProbe = new SourceConfigProbeService(
            catalog,
            connectors,
            undefined,
            logger,
            async (connectionId) => {
                const connection = await repository.getConnection(connectionId);
                return connection === null
                    ? null
                    : {
                        id: connection.id,
                        connectorId: connection.connectorId,
                        configJson: connection.configJson,
                    };
            },
        );
        const connectionProbe = new ConnectionProbeService(
            repository,
            (connectorId) => connectors.resolveByConnectorId(connectorId),
            undefined,
            logger,
        );
        const workflowHost = config.workflowHostEnabled
            ? createWorkflowHost({
                prisma: core.storage.prisma,
                blobs: core.storage.blobs,
                definitions: [
                    createIngestWorkflowDefinition(),
                    createMediaCleanupWorkflowDefinition(),
                    createStoryAgentWorkflowDefinition(),
                    createStoryDeepReadWorkflowDefinition(),
                    createWorkspaceSynthesisWorkflowDefinition(),
                ],
                actions: [
                    createWorkerAgentInvocationV2Action({
                        models: new PrismaAgentModelResolver(
                            core.storage.prisma,
                            core.adapters.systemConfigRepo,
                        ),
                        secrets: core.storage.secrets,
                    }),
                    ...createIngestActions({
                        resolveConnector: (source) => connectors.resolve(source),
                        blobs: core.storage.blobs,
                        domain: repository,
                        unchangedItems: repository,
                        mediaAcquirer,
                        mediaRetrier: mediaAcquirer,
                        retryCandidates: repository,
                        connectorState: (source) =>
                            resolveConnectorStateHandle(connectorStateStore, catalog, source, logger),
                        knowledgeEnqueuer: core.services.postIngestKnowledge,
                        logger,
                    }),
                    ...createMediaCleanupActions({ domain: repository, logger }),
                    createStoryAgentSaveAction(core.adapters.storyAgentCandidateRepo),
                    createStoryDeepReadPublishAction(repository),
                    createWorkspaceArtifactPublishAction(core.adapters.workspaceSynthesis),
                ],
                owner: instanceId,
                workerId: config.workerId,
                leaseMs: config.leaseMs,
                logger,
                onAttemptStarted: (attempt) => workerAdminServer?.service.registerAttempt({
                    ...attempt,
                    lane: "workflow-activity",
                }),
                onAttemptFinished: (attemptId) => workerAdminServer?.service.finishAttempt(attemptId),
            })
            : null;

        const workflowControl = workflowHost
            ? new IngestWorkflowControlService({
                store: workflowHost.store,
                getSourceExecutionSnapshot: async (sourceId) => (await repository.getSource(sourceId)) ?? null,
                getCheckpointSnapshot: (planId) => repository.getCheckpointSnapshot(planId),
            })
            : null;
        const scheduleQueue = workflowControl
            ? createScheduleQueue({
                listScheduleTriggers: () => repository.listScheduleTriggers(),
                queue: workflowControl,
                logger,
            })
            : null;
        const worker = new IngestionWorker(repository, ingestion, {
            owner: instanceId,
            leaseMs: config.leaseMs,
            probe,
            configProbe,
            connectionProbe,
            schedule: workflowHost === null,
            logger,
        });
        const executableActionRefs = new Set(
            workflowHost?.actions.descriptors().map((descriptor) => descriptor.ref) ?? [],
        );
        const workflowEvidence = workflowHost
            ? catalog.listWorkflowDefinitions().map((definition) => ({
                ref: definition.ref,
                manifestHash: definition.manifestHash,
            }))
            : [];
        const actionEvidence = catalog.listActionDefinitions()
            .filter((definition) => executableActionRefs.has(definition.ref))
            .map((definition) => ({
                ref: definition.ref,
                manifestHash: definition.manifestHash,
                executionPlacements: [definition.executionPlacement],
            }));
        const connectorEvidence = catalog.listSourceDefinitions().map((definition) => ({
            ref: definition.ref,
            manifestHash: definition.manifestHash,
        }));
        const adminComponentHealth = async () => {
            const checkedAt = new Date().toISOString();
            const health = await repository.health();
            const storage = toWorkerComponentHealth(health.storageStatus, checkedAt);
            return {
                migration: toWorkerComponentHealth(health.migrationStatus, checkedAt),
                taskStore: storage,
                definitionCatalog: workflowHost
                    ? workerComponent("ready", checkedAt)
                    : workerComponent("disabled", checkedAt),
                actionRegistry: workflowHost
                    ? workerComponent("ready", checkedAt)
                    : workerComponent("disabled", checkedAt),
                connectorRegistry: workerComponent("ready", checkedAt),
                valueStore: storage,
            } satisfies Record<string, ComponentHealth>;
        };

        if (config.workerAdminEnabled) {
            workerAdminServer = createWorkerAdminServer({
                workerId: config.workerId,
                instanceId,
                version: config.version,
                mode: "direct",
                host: config.workerAdminHost,
                port: config.workerAdminPort,
                authorize: config.workerAdminToken
                    ? (request) => request.headers.authorization === `Bearer ${config.workerAdminToken}`
                    : undefined,
                lanes: workflowHost
                    ? [
                        { lane: "workflow-run" },
                        { lane: "workflow-activity" },
                        { lane: "workflow-completion" },
                        { lane: "legacy" },
                    ]
                    : [{ lane: "legacy" }],
                health: adminComponentHealth,
                genericCapabilities: workflowHost
                    ? ["source:read", "connector:execute", "workflow:execute", "library:write"]
                    : ["source:read", "connector:execute"],
                workflowEvidence,
                actionEvidence,
                connectorEvidence,
                limits: { maxConcurrency: workflowHost ? 4 : 1 },
                onDrain: async () => {
                    await runtime?.requestShutdown("ADMIN_DRAIN");
                },
                onDrainTimeout: async () => {
                    await runtime?.forceShutdown("ADMIN_DRAIN_TIMEOUT");
                },
            });
            await workerAdminServer.start();
            workerAdminServer.service.markReady();
            const address = workerAdminServer.server.address();
            const port = address && typeof address !== "string" ? address.port : config.workerAdminPort;
            logger.info("worker.admin.started", {
                host: config.workerAdminHost,
                port,
            });
        }

        runtime = new WorkerRuntime({
            repository,
            workflowHost,
            workflowControl,
            worker,
            workerAdminServer,
            logger,
            closeLogger: () => logger.close(),
            config,
            instanceId,
            heartbeat,
            queueScheduledWorkflowSources: scheduleQueue ?? (async () => undefined),
            activeAttemptCount: () => workerAdminServer?.service.status().activeAttemptCount ?? 0,
        });

        logger.info("worker.started", {
            intervalMs: config.pollMs,
            leaseMs: config.leaseMs,
            mode: process.env.NODE_ENV ?? "development",
            workflowHostEnabled: config.workflowHostEnabled,
            workflowActionRefs: workflowHost?.actions.descriptors().map((descriptor) => descriptor.ref) ?? [],
        });
        const stopForSignal = (reason: string): void => {
            void runtime?.requestShutdown(reason).then((result) => {
                process.exitCode = result.status === "succeeded" ? 0 : 1;
            });
        };
        process.once("SIGINT", () => stopForSignal("SIGINT"));
        process.once("SIGTERM", () => stopForSignal("SIGTERM"));
        await runtime.start();
    } catch (error) {
        workerAdminServer?.service.markStopped();
        await workerAdminServer?.close().catch(() => undefined);
        await core.close().catch(() => undefined);
        await logger.close().catch(() => undefined);
        throw error;
    }
}
