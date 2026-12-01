import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    createSourceCommandSchema,
    type CollectionPlanSnapshot,
    type CollectionPlanWebhookEntry,
    type ConnectionInstance,
    type HealthResponse,
    type MediaCleanupReport,
    type SourceKnowledgePolicy,
    type SourceMediaPolicy,
    type SourceSnapshot,
} from "@cosmos/api-views";
import {
    CosmosTransportError,
} from "@cosmos/api-views";
import { readManifestFields, toConfigFromFields, validateManifestFields, type ProbeState, type SourceDefinitionState } from "@/features/automation/model/source-form-schema";
import { client, delay, readError } from "@/shared/model/client";
import { toScheduleIntervalMs, RSS_SOURCE_DEFINITION_REF, RSS_OPERATION_ID, PROBE_POLL_INTERVAL_MS, PROBE_POLL_TIMEOUT_MS } from "@/features/automation/model/source-defaults";
import { useGuardedList } from "@/shared/utils/list-write-guard";
import type { UseFormReturn } from "react-hook-form";

import type { SourceFormValues } from "@/features/automation/model/source-form-schema";
import { messages } from "@/shared/copy/messages";
import type { WorkspaceContext } from "@/shared/model/page-bridge";

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useSourceWorkspace(
    ctx: WorkspaceContext,
    sourceForm: UseFormReturn<SourceFormValues>,
    shared: {
        error: string | null;
        loading: boolean;
        sources: readonly SourceSnapshot[];
        setSources: (next: readonly SourceSnapshot[]) => void;
    },
    feedApi: { refresh: () => Promise<void> },
) {
    const [health, setHealth] = useState<HealthResponse | null>(null);
    /** 共享加载态:入队/探测/看板等操作都会用到。 */
    const [runningPlanId, setRunningPlanId] = useState<string | null>(null);
    const [activatingPlanId, setActivatingPlanId] = useState<string | null>(null);
    const [deletingPlanId, setDeletingPlanId] = useState<string | null>(null);
    const [runRefreshToken, setRunRefreshToken] = useState(0);
    const [checkingService, setCheckingService] = useState(false);
    const [showSourceForm, setShowSourceForm] = useState(false);
    const [definitionState, setDefinitionState] = useState<SourceDefinitionState>({status: "loading"});
    /** 表单当前选中的来源定义；默认 RSS（唯一无需额外前置条件的定义）。 */
    const [selectedDefinitionRef, setSelectedDefinitionRef] = useState<string>(RSS_SOURCE_DEFINITION_REF);
    /** 表单当前选中的操作；默认 RSS 的抓取操作（EXT-006）。 */
    const [selectedOperationId, setSelectedOperationId] = useState<string>(RSS_OPERATION_ID);
    const [probeState, setProbeState] = useState<ProbeState>({status: "idle"});
    const [plans, setPlans] = useState<readonly CollectionPlanSnapshot[]>([]);
    const [connections, setConnections] = useState<readonly ConnectionInstance[]>([]);
    /**
     * 计划与连接都由多次读取写入（首屏、动作后的重读），读取之间没有顺序保证：
     * 先发起的那次读取晚落地时，会把刚建出来的计划从列表里抹掉，行内按钮也就再也等不到。
     */
    const planList = useGuardedList(setPlans);
    const connectionList = useGuardedList(setConnections);
    const probeConfigKeyRef = useRef<string | null>(null);
    const planSummary = useMemo(() => {
        if (plans.length === 0) {
            return messages.notices.source.noPlans;
        }
        return messages.notices.source.planSummary(
            plans.length,
            plans.filter((plan) => plan.enabled).length,
        );
    }, [plans]);

    /**
     * 产品面的对象是采集计划（ADR-0023 决策 5），列表与表单的连接选择都读它；
     * 连接名要在分组标题里显示，所以两个列表一起取。
     */
    const loadPlans = useCallback(async (): Promise<void> => {
        const planRead = planList.beginRead();
        const connectionRead = connectionList.beginRead();
        try {
            const [nextPlans, nextConnections] = await Promise.all([
                client.listCollectionPlans(),
                client.listConnections(),
            ]);
            planList.writeFromRead(nextPlans, planRead);
            connectionList.writeFromRead(nextConnections, connectionRead);
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    }, [ctx, planList, connectionList]);

    /**
     * 首屏加载在 effect 内直接发起：`react-hooks/set-state-in-effect` 会把 effect 直接调用的
     * 局部 async 函数内联展开，把 `await` 之后的 setState 判成同步 setState；setState 落在
     * `.then` 回调里才会被认成异步（同 connection-panel）。cancelled 守卫同时挡掉卸载后的写入。
     */
    useEffect(() => {
        let cancelled = false;
        const planRead = planList.beginRead();
        const connectionRead = connectionList.beginRead();
        void Promise.all([
            client.listCollectionPlans(),
            client.listConnections(),
        ])
            .then(([nextPlans, nextConnections]) => {
                if (cancelled) return;
                planList.writeFromRead(nextPlans, planRead);
                connectionList.writeFromRead(nextConnections, connectionRead);
            })
            .catch((caught: unknown) => {
                if (cancelled) return;
                ctx.setError(readError(caught));
            });
        return () => {
            cancelled = true;
        };
    }, [ctx, planList, connectionList]);

    /**
     * 表单字段由 catalog manifest 驱动；目录不可用时只提供重试，不回退硬编码字段。
     * 目录里可能有多个来源定义（rss / bilibili / aihot），全部保留供表单选择。
     */
    const loadDefinitions = useCallback(async (): Promise<void> => {
        setDefinitionState({status: "loading"});
        try {
            const definitions = await client.listSourceDefinitions();
            const enabled = definitions.filter((item) => item.status === "enabled");
            if (enabled.length === 0) {
                setDefinitionState({status: "error", message: messages.notices.source.noDefinitions});
                return;
            }
            setDefinitionState({status: "ready", manifests: enabled});
        } catch (caught) {
            setDefinitionState({status: "error", message: readError(caught)});
        }
    }, []);

    /** 当前来源定义、操作与它的字段规则；字段规则同时驱动校验与 config 构造。 */
    const selectedManifest = definitionState.status === "ready"
        ? definitionState.manifests.find((item) => item.ref === selectedDefinitionRef) ?? null
        : null;
    const manifestFields = useMemo(
        () => (selectedManifest ? readManifestFields(selectedManifest, selectedOperationId) : []),
        [selectedManifest, selectedOperationId],
    );

    /** 换来源定义就整组重置配置字段：旧定义的字段值对新定义没有意义。 */
    const selectDefinition = useCallback((ref: string): void => {
        setSelectedDefinitionRef(ref);
        // 操作也跟着换：旧定义的操作 id 在新定义里可能不存在（EXT-006）。
        const nextManifest = definitionState.status === "ready"
            ? definitionState.manifests.find((item) => item.ref === ref) ?? null
            : null;
        setSelectedOperationId(nextManifest?.operationIds[0] ?? RSS_OPERATION_ID);
        sourceForm.setValue("config", {});
        setProbeState({status: "idle"});
        probeConfigKeyRef.current = null;
    }, [definitionState, sourceForm]);

    /** 换操作同样重置配置字段：search 的查询词对 fetch 没有意义（EXT-006）。 */
    const selectOperation = useCallback((operationId: string): void => {
        setSelectedOperationId(operationId);
        sourceForm.setValue("config", {});
        setProbeState({status: "idle"});
        probeConfigKeyRef.current = null;
    }, [sourceForm]);

    // 测试结果只对提交时的配置有效；字段一变立即作废，避免旧结果误导保存决定。
    const watchedConfig = sourceForm.watch("config");
    const watchedScheduleInterval = sourceForm.watch("scheduleIntervalMinutes");
    const onTestSourceConfig = async (): Promise<void> => {
        const valid = await sourceForm.trigger();
        if (!valid || !selectedManifest) {
            return;
        }
        const values = sourceForm.getValues();
        const config = toConfigFromFields(manifestFields, values.config);
        probeConfigKeyRef.current = JSON.stringify(config);
        setProbeState({status: "running"});
        try {
            let snapshot = await client.createSourceConfigProbe({
                sourceDefinitionRef: selectedManifest.ref,
                operationId: selectedOperationId,
                config,
                // 未保存配置的探测也要给连接（Proposal connection-login-lifecycle-v1 决定 1）：
                // `feed` 这类需要登录态的操作靠它拿 profile；没选连接就是 null。
                connectionId: values.connectionId === "" ? null : values.connectionId,
            });
            const deadline = Date.now() + PROBE_POLL_TIMEOUT_MS;
            while (
                snapshot.status !== "succeeded"
                && snapshot.status !== "failed_terminal"
                && snapshot.status !== "cancelled"
            ) {
                if (Date.now() >= deadline) {
                    if (probeConfigKeyRef.current !== null) {
                        setProbeState({status: "timeout"});
                    }
                    return;
                }
                await delay(PROBE_POLL_INTERVAL_MS);
                snapshot = await client.getSourceConfigProbe(snapshot.id);
            }
            if (snapshot.status === "succeeded" && snapshot.result) {
                if (probeConfigKeyRef.current !== null) {
                    setProbeState({status: "succeeded", result: snapshot.result});
                }
                return;
            }
            if (probeConfigKeyRef.current !== null) {
                setProbeState({
                    status: "failed",
                    message: snapshot.error ?? messages.notices.source.probeNoResult,
                });
            }
        } catch (caught) {
            if (probeConfigKeyRef.current !== null) {
                setProbeState({status: "failed", message: readError(caught)});
            }
        }
    };

    const closeSourceForm = useCallback((): void => {
        setShowSourceForm(false);
        sourceForm.reset();
        setProbeState({status: "idle"});
        probeConfigKeyRef.current = null;
        ctx.setError(null);
    }, [ctx, sourceForm]);

    const onCreateSource = sourceForm.handleSubmit(async (values) => {
        ctx.setError(null);
        if (!selectedManifest) {
            ctx.setError(messages.notices.source.noDefinitionsToSave);
            return;
        }
        // 字段级校验先跑：能从 JSON Schema 判断的规则在本地就报，不发给服务端。
        // 更细的规则（如 Bilibili 的条件必填）由服务端 canonical schema 裁决并回显。
        const fieldErrors = validateManifestFields(manifestFields, values.config);
        if (Object.keys(fieldErrors).length > 0) {
            for (const [field, message] of Object.entries(fieldErrors)) {
                sourceForm.setError(`config.${field}` as "config", {message});
            }
            ctx.setError(messages.notices.source.invalidConfig);
            return;
        }
        try {
            await client.createSource(createSourceCommandSchema.parse({
                name: values.name,
                sourceDefinitionRef: selectedManifest.ref,
                operationId: selectedOperationId,
                config: toConfigFromFields(manifestFields, values.config),
                scheduleIntervalMs: toScheduleIntervalMs(values),
                connectionId: values.connectionId === "" ? null : values.connectionId,
            }));
            ctx.setNotice(messages.notices.source.planSaved);
            setShowSourceForm(false);
            sourceForm.reset();
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    });

    const saveMediaPolicy = async (
        plan: CollectionPlanSnapshot,
        policy: SourceMediaPolicy,
    ): Promise<void> => {
        ctx.setError(null);
        try {
            // 媒体预算归采集计划（ADR-0023 决策 2）：写入口是计划端点，CAS 用计划自己的
            // revision；来源端点不再接受 config.media。
            await client.updateCollectionPlan(plan.id, {
                mediaPolicy: policy,
                baseRevisionId: plan.revisionId,
            });
            ctx.setNotice(messages.notices.source.mediaPolicySaved(plan.name));
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                ctx.setError(messages.notices.source.planVersionConflict);
                await Promise.all([feedApi.refresh(), loadPlans()]);
            }
            throw caught;
        }
    };

    const saveKnowledgePolicy = async (
        plan: CollectionPlanSnapshot,
        policy: SourceKnowledgePolicy,
    ): Promise<void> => {
        ctx.setError(null);
        try {
            await client.updateCollectionPlan(plan.id, {
                knowledgePolicy: policy,
                baseRevisionId: plan.revisionId,
            });
            ctx.setNotice(messages.notices.source.knowledgePolicySaved(plan.name));
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                ctx.setError(messages.notices.source.planVersionConflict);
                await Promise.all([feedApi.refresh(), loadPlans()]);
            }
            throw caught;
        }
    };

    /**
     * Webhook 入口（ADR-0024）：生成/轮换返回**唯一一次**明文凭证，之后读投影只回答
     * 「已配置」；轮换会立即作废旧凭证，所以刷新计划列表让入口地址同步。
     */
    const rotateWebhookEntry = async (plan: CollectionPlanSnapshot): Promise<CollectionPlanWebhookEntry> => {
        ctx.setError(null);
        try {
            const entry = await client.rotateCollectionPlanWebhookEntry(plan.id);
            ctx.setNotice(messages.notices.source.webhookRotated(plan.name));
            await loadPlans();
            return entry;
        } catch (caught) {
            ctx.setError(readError(caught));
            throw caught;
        }
    };

    const revokeWebhookEntry = async (plan: CollectionPlanSnapshot): Promise<void> => {
        ctx.setError(null);
        try {
            await client.revokeCollectionPlanWebhookEntry(plan.id);
            ctx.setNotice(messages.notices.source.webhookRevoked(plan.name));
            await loadPlans();
        } catch (caught) {
            ctx.setError(readError(caught));
            throw caught;
        }
    };

    /**
     * 保留期清理是显式的维护 Run（ADR-0015）：预览用 dryRun，确认才删除字节。
     * Worker 异步执行，这里轮询到终态再回报结果。
     */
    const runMediaCleanup = async (dryRun: boolean): Promise<MediaCleanupReport> => {
        let snapshot = await client.createMediaCleanup(
            { dryRun },
            `web-media-cleanup:${dryRun ? "preview" : "confirm"}:${crypto.randomUUID()}`,
        );
        const deadline = Date.now() + 30_000;
        while (snapshot.status === "queued" || snapshot.status === "running") {
            if (Date.now() > deadline) {
                throw new Error(messages.notices.source.cleanupTimeout);
            }
            await new Promise((resolve) => setTimeout(resolve, 1_000));
            snapshot = await client.getMediaCleanup(snapshot.runId);
        }
        if (snapshot.status !== "succeeded" || !snapshot.report) {
            throw new Error(snapshot.error ?? messages.notices.source.cleanupFailed);
        }
        return snapshot.report;
    };

    const toggleActivation = async (plan: CollectionPlanSnapshot, enabled: boolean): Promise<void> => {
        setActivatingPlanId(plan.id);
        ctx.setError(null);
        try {
            // 启用状态归采集计划（ADR-0023 决策 2），CAS 用计划自己的 revision。
            await client.updateCollectionPlan(plan.id, {
                enabled,
                baseRevisionId: plan.revisionId,
            });
            ctx.setNotice(enabled
                ? messages.notices.source.planEnabled(plan.name)
                : messages.notices.source.planDisabled(plan.name));
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                ctx.setError(messages.notices.source.planStateConflict);
                await Promise.all([feedApi.refresh(), loadPlans()]);
            } else {
                ctx.setError(readError(caught));
            }
        } finally {
            setActivatingPlanId(null);
        }
    };

    /**
     * 删除计划（AUT-001）。v1 的删除仍是目标域命令（`DELETE /collection-plans/{id}` 是
     * Planned），所以用计划读投影上的 `sourceId`／`sourceRevisionId` 发它。墓碑语义：计划
     * 从看板消失、调度停止，但已录入的条目与来源历史全部保留（Entry.sourceInstanceId 是
     * 必填级联外键，硬删会带走历史）。二次确认在列表组件的两段按钮里。
     */
    const deletePlan = async (plan: CollectionPlanSnapshot): Promise<void> => {
        setDeletingPlanId(plan.id);
        ctx.setError(null);
        try {
            await client.deleteSource(plan.sourceId, {
                baseRevisionId: plan.sourceRevisionId,
                actor: "user",
                reason: messages.notices.source.planDeletedByBoardReason,
            }, `web-deletion:${plan.sourceId}:${plan.sourceRevisionId}`);
            ctx.setNotice(messages.notices.source.planDeleted(plan.name));
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 409) {
                ctx.setError(messages.notices.source.planDeleteConflict);
                await Promise.all([feedApi.refresh(), loadPlans()]);
            } else {
                ctx.setError(readError(caught));
            }
        } finally {
            setDeletingPlanId(null);
        }
    };

    const checkService = async (): Promise<void> => {
        if (checkingService) {
            return;
        }
        setCheckingService(true);
        ctx.setError(null);
        try {
            const result = await client.health();
            setHealth(result);
            // 报告一个状态，不是完成一次写入：走 info。
            ctx.setNotice(messages.notices.source.storageStatus(result.storageStatus), "info");
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            setCheckingService(false);
        }
    };

    const runPlan = async (plan: CollectionPlanSnapshot): Promise<void> => {
        setRunningPlanId(plan.id);
        ctx.setError(null);
        try {
            // v1 手动运行沿用目标域路由（计划级运行路由后置，见 API Draft §4.3）。
            const result = await client.triggerSource(plan.sourceId);
            const queued = result.status === "queued" || result.status === "running";
            // 「已排队」是写成功；其余是报告一个状态，走 info。
            ctx.setNotice(
                queued
                    ? messages.notices.source.runQueued(result.id)
                    : messages.notices.source.runStatus(result.status),
                queued ? "success" : "info",
            );
            setRunRefreshToken((value) => value + 1);
            await Promise.all([feedApi.refresh(), loadPlans()]);
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            setRunningPlanId(null);
        }
    };


    return {
        activatingPlanId,
        checkService,
        checkingService,
        connections,
        definitionState,
        deletePlan,
        deletingPlanId,
        health,
        loadDefinitions,
        loadPlans,
        manifestFields,
        planSummary,
        plans,
        probeConfigKeyRef,
        selectDefinition,
        selectOperation,
        selectedDefinitionRef,
        selectedOperationId,
        selectedManifest,
        setProbeState,
        onCreateSource,
        onTestSourceConfig,
        probeState,
        revokeWebhookEntry,
        rotateWebhookEntry,
        runMediaCleanup,
        runRefreshToken,
        runPlan,
        runningPlanId,
        saveMediaPolicy,
        saveKnowledgePolicy,
        closeSourceForm,
        setShowSourceForm,
        showSourceForm,
        toggleActivation,
    };
}
