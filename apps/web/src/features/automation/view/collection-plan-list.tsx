import { Play, Power, PowerOff, SlidersHorizontal, Sparkles, Trash2, Webhook } from "lucide-react";
import { useMemo, useState } from "react";

import type {
    CollectionPlanSnapshot,
    CollectionPlanWebhookEntry,
    ConnectionInstance,
    MediaCleanupReport,
    SourceKnowledgePolicy,
    SourceMediaPolicy,
} from "@cosmos/api-views";

import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
    describeKnowledgePolicy,
    knowledgePolicyFormValues,
    parseKnowledgePolicyForm,
    type KnowledgePolicyFormValues,
} from "@/features/automation/model/knowledge-policy";
import { messages } from "@/shared/copy/messages";
import {
    describeMediaPolicy,
    mediaPolicyFormValues,
    parseMediaPolicyForm,
    type MediaPolicyFormValues,
} from "@/features/automation/model/media-policy";

type CollectionPlanListProps = {
    onRun: (plan: CollectionPlanSnapshot) => Promise<void>;
    onToggleActivation: (plan: CollectionPlanSnapshot, enabled: boolean) => Promise<void>;
    /** 删除计划（AUT-001，v1 仍是目标域命令）：墓碑语义，已录入历史保留；入口自己做两段确认。 */
    onDelete?: (plan: CollectionPlanSnapshot) => Promise<void>;
    /** 保存计划级媒体策略（ADR-0014）：只影响之后入队的采集。 */
    onSaveMediaPolicy: (plan: CollectionPlanSnapshot, policy: SourceMediaPolicy) => Promise<void>;
    onSaveKnowledgePolicy?: (plan: CollectionPlanSnapshot, policy: SourceKnowledgePolicy) => Promise<void>;
    /**
     * Webhook 入口（ADR-0024）：生成/轮换返回唯一一次明文凭证，撤销删掉入口与凭证字节。
     * 两者都省略时该行的入口面板不出现（组件实验室等只读场景）。
     */
    onRotateWebhookEntry?: (plan: CollectionPlanSnapshot) => Promise<CollectionPlanWebhookEntry>;
    onRevokeWebhookEntry?: (plan: CollectionPlanSnapshot) => Promise<void>;
    /** 保留期清理：预览（dryRun）与确认执行（ADR-0015 决策 7）。 */
    onPreviewMediaCleanup?: () => Promise<MediaCleanupReport>;
    onConfirmMediaCleanup?: () => Promise<MediaCleanupReport>;
    activatingPlanId?: string | null;
    deletingPlanId?: string | null;
    runningPlanId?: string | null;
    plans: readonly CollectionPlanSnapshot[];
    /** 用于把计划的 `connectionId` 显示成连接名（ADR-0017）。 */
    connections: readonly ConnectionInstance[];
};

/**
 * 提示层在 `load` 之后才异步取回（Task 37 切片 3）。
 *
 * 为什么不在首屏就挂上：`@base-ui/react` 的浮层依赖未压缩约 450 KB，静态引入会把首页
 * 首屏 JS 从 320.9 KB 顶到 339.4 KB，超过 E7 的 335.9 KB 预算（实测）。首屏 JS 由浏览器
 * 在 `load` 那一刻结算，取回动作发生在 `load` 之后，这份依赖就不计入首屏。
 *
 * 为什么等 `load` 而不是在 `useEffect` 里直接取：hydration 的 effect 仍可能早于 `load`。
 * `document.readyState === "complete"` 是同一条件的兜底，避免 `load` 已经错过时永不加载。
 *
 * 取回失败或尚未取回时一律回落成 `null`，调用方据此渲染纯按钮：提示是增强，不是前置条件。
 */
import {
    entryAddress,
    formatLastRun,
    groupPlans,
    scheduleLine,
    webhookCallExample,
} from "@/features/automation/view/collection-plan-list/format";
import {
    IconAction,
    IconActionTooltipContext,
    useIconActionTooltip,
} from "@/features/automation/view/collection-plan-list/icon-action";
import { MediaCleanupSection } from "@/features/automation/view/collection-plan-list/media-cleanup";
import { MediaPolicyForm } from "@/features/automation/view/collection-plan-list/media-policy-form";
import { KnowledgePolicyForm } from "@/features/automation/view/collection-plan-list/knowledge-policy-form";

export function CollectionPlanList({
    onRun,
    onToggleActivation,
    onDelete,
    onSaveMediaPolicy,
    onSaveKnowledgePolicy,
    onRotateWebhookEntry,
    onRevokeWebhookEntry,
    onPreviewMediaCleanup,
    onConfirmMediaCleanup,
    activatingPlanId = null,
    deletingPlanId = null,
    runningPlanId = null,
    plans,
    connections,
}: CollectionPlanListProps) {
    const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null);
    const [editingKnowledgePolicyId, setEditingKnowledgePolicyId] = useState<string | null>(null);
    // 删除是两段确认：第一次点击把该行切到确认态，第二次才发命令。
    const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
    const [policyForm, setPolicyForm] = useState<MediaPolicyFormValues>({
        images: "download",
        maxFileMb: "",
        maxRunMb: "",
        retryMaxAttempts: "",
        retentionDays: "",
    });
    const [policyError, setPolicyError] = useState<string | null>(null);
    const [knowledgePolicyForm, setKnowledgePolicyForm] = useState<KnowledgePolicyFormValues>(
        () => knowledgePolicyFormValues(null),
    );
    const [knowledgePolicyError, setKnowledgePolicyError] = useState<string | null>(null);
    const [cleanupPreview, setCleanupPreview] = useState<MediaCleanupReport | null>(null);
    const [cleanupResult, setCleanupResult] = useState<MediaCleanupReport | null>(null);
    const [cleanupBusy, setCleanupBusy] = useState(false);
    const [cleanupError, setCleanupError] = useState<string | null>(null);
    // 入口面板同一时刻只开一个；明文凭证只保留在打开它的这一次交互里。
    const [webhookPlanId, setWebhookPlanId] = useState<string | null>(null);
    const [webhookEntry, setWebhookEntry] = useState<CollectionPlanWebhookEntry | null>(null);
    const [webhookBusy, setWebhookBusy] = useState(false);
    const [webhookError, setWebhookError] = useState<string | null>(null);
    const groups = useMemo(() => groupPlans(plans, connections), [plans, connections]);
    const TooltipLayer = useIconActionTooltip();

    const toggleWebhookPanel = (plan: CollectionPlanSnapshot): void => {
        setWebhookEntry(null);
        setWebhookError(null);
        setWebhookPlanId((current) => (current === plan.id ? null : plan.id));
    };

    const rotateWebhookEntry = async (plan: CollectionPlanSnapshot): Promise<void> => {
        if (!onRotateWebhookEntry) return;
        setWebhookBusy(true);
        setWebhookError(null);
        try {
            setWebhookEntry(await onRotateWebhookEntry(plan));
        } catch (error) {
            setWebhookError(error instanceof Error ? error.message : "生成 Webhook 入口失败。");
        } finally {
            setWebhookBusy(false);
        }
    };

    const revokeWebhookEntry = async (plan: CollectionPlanSnapshot): Promise<void> => {
        if (!onRevokeWebhookEntry) return;
        setWebhookBusy(true);
        setWebhookError(null);
        try {
            await onRevokeWebhookEntry(plan);
            setWebhookEntry(null);
        } catch (error) {
            setWebhookError(error instanceof Error ? error.message : "撤销 Webhook 入口失败。");
        } finally {
            setWebhookBusy(false);
        }
    };

    const previewCleanup = async (): Promise<void> => {
        if (!onPreviewMediaCleanup) return;
        setCleanupBusy(true);
        setCleanupError(null);
        setCleanupResult(null);
        try {
            setCleanupPreview(await onPreviewMediaCleanup());
        } catch (error) {
            setCleanupError(error instanceof Error ? error.message : "预览过期媒体失败。");
        } finally {
            setCleanupBusy(false);
        }
    };

    const confirmCleanup = async (): Promise<void> => {
        if (!onConfirmMediaCleanup) return;
        setCleanupBusy(true);
        setCleanupError(null);
        try {
            setCleanupResult(await onConfirmMediaCleanup());
            setCleanupPreview(null);
        } catch (error) {
            setCleanupError(error instanceof Error ? error.message : "清理过期媒体失败。");
        } finally {
            setCleanupBusy(false);
        }
    };

    const startEditingPolicy = (plan: CollectionPlanSnapshot): void => {
        setEditingPolicyId(plan.id);
        setEditingKnowledgePolicyId(null);
        setPolicyForm(mediaPolicyFormValues(plan.mediaPolicy));
        setPolicyError(null);
    };

    const submitPolicy = async (plan: CollectionPlanSnapshot): Promise<void> => {
        const parsed = parseMediaPolicyForm(policyForm);
        if (!parsed.ok) {
            setPolicyError(parsed.message);
            return;
        }
        setPolicyError(null);
        try {
            await onSaveMediaPolicy(plan, parsed.policy);
            setEditingPolicyId(null);
        } catch (error) {
            setPolicyError(error instanceof Error ? error.message : "保存媒体策略失败。");
        }
    };

    const startEditingKnowledgePolicy = (plan: CollectionPlanSnapshot): void => {
        setEditingKnowledgePolicyId(plan.id);
        setEditingPolicyId(null);
        setKnowledgePolicyForm(knowledgePolicyFormValues(plan.knowledgePolicy));
        setKnowledgePolicyError(null);
    };

    const submitKnowledgePolicy = async (plan: CollectionPlanSnapshot): Promise<void> => {
        if (!onSaveKnowledgePolicy) return;
        const parsed = parseKnowledgePolicyForm(knowledgePolicyForm);
        if (!parsed.ok) {
            setKnowledgePolicyError(parsed.message);
            return;
        }
        setKnowledgePolicyError(null);
        try {
            await onSaveKnowledgePolicy(plan, parsed.policy);
            setEditingKnowledgePolicyId(null);
        } catch (error) {
            setKnowledgePolicyError(
                error instanceof Error ? error.message : messages.automation.knowledgePolicy.saveFailed,
            );
        }
    };

    return (
        /**
         * 提示层在组件内部取回一次，再经 context 分发给行内按钮（Task 37 切片 3）：
         * 本组件同时被 `/automation` 与首页看板的 `planListSlot` 使用，挂在某一页会漏掉
         * 另一处，挂外壳 layout 又超出本 Task 范围；包在这里既不漏也不越界。
         */
        <IconActionTooltipContext.Provider value={TooltipLayer}>
            <section className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
                <h2 className="font-display text-lg font-semibold tracking-tight">采集计划</h2>
                <p className="text-sm text-muted-foreground">
                    {plans.length === 0
                        ? "采集计划随来源一同创建，一个来源对应一个计划。"
                        : "启用后按各自频率自动抓取；同一个连接下可以有多个计划，互不影响。"}
                </p>
            </div>
            {plans.length === 0 ? (
                <p className="rounded-[var(--radius-control)] border border-dashed px-3 py-4 text-sm leading-6 text-muted-foreground">
                    还没有采集计划；点击右上角“新建来源”开始，保存后会自动生成采集计划。
                </p>
            ) : (
                <div className="flex flex-col gap-4">
                    {groups.map((group) => (
                        <div key={group.key} className="flex flex-col gap-1" data-plan-group={group.key}>
                            <h3 className="text-xs font-medium text-muted-foreground">
                                {group.label}
                                <span className="ml-1 font-normal">（{group.plans.length} 个计划）</span>
                            </h3>
                            <ul className="flex flex-col">
                                {group.plans.map((plan) => {
                                    const running = runningPlanId === plan.id;
                                    const activating = activatingPlanId === plan.id;
                                    const deleting = deletingPlanId === plan.id;
                                    const confirmingDelete = confirmingDeleteId === plan.id;
                                    const editingPolicy = editingPolicyId === plan.id;
                                    const editingKnowledgePolicy = editingKnowledgePolicyId === plan.id;
                                    const webhookOpen = webhookPlanId === plan.id;
                                    return (
                                        <li
                                            key={plan.id}
                                            className="mb-1 flex flex-col gap-2 rounded-[var(--radius-card)] bg-[color-mix(in_srgb,var(--foreground)_4%,var(--background))] px-3 py-3"
                                        >
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="flex min-w-0 flex-col gap-0.5">
                                                    <div className="flex min-w-0 items-center gap-2">
                                                        <Badge
                                                            variant={plan.enabled ? "secondary" : "outline"}
                                                            className="shrink-0"
                                                        >
                                                            {plan.enabled ? "已启用" : "已停用"}
                                                        </Badge>
                                                        <span className="truncate text-sm font-medium">{plan.name}</span>
                                                    </div>
                                                    <span className="text-xs">{scheduleLine(plan)}</span>
                                                    {onRotateWebhookEntry && (
                                                        <span className="text-xs text-muted-foreground">
                                                            Webhook 入口：{plan.webhook ? "已配置" : "未生成"}
                                                        </span>
                                                    )}
                                                    <span className="text-xs text-muted-foreground">
                                                        媒体策略：{describeMediaPolicy(plan.mediaPolicy)}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {messages.automation.knowledgePolicy.summaryLabel}
                                                        {describeKnowledgePolicy(plan.knowledgePolicy)}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {formatLastRun(plan.lastRunAt)}
                                                    </span>
                                                    {plan.lastError && (
                                                        <span
                                                            title={plan.lastError}
                                                            className="truncate text-xs text-destructive"
                                                        >
                                                            {plan.lastError}
                                                        </span>
                                                    )}
                                                </div>
                                                <div className="flex shrink-0 items-center gap-1">
                                                    <IconAction
                                                        label={plan.enabled ? `停用 ${plan.name}` : `启用 ${plan.name}`}
                                                        size="icon-sm"
                                                        variant="outline"
                                                        disabled={activating || running}
                                                        onClick={() => void onToggleActivation(plan, !plan.enabled)}
                                                    >
                                                        {plan.enabled ? <PowerOff aria-hidden={true} /> : <Power aria-hidden={true} />}
                                                    </IconAction>
                                                    <IconAction
                                                        label={`立即抓取 ${plan.name}`}
                                                        size="icon-sm"
                                                        variant="outline"
                                                        disabled={!plan.enabled || running || activating}
                                                        onClick={() => void onRun(plan)}
                                                    >
                                                        <Play aria-hidden={true} />
                                                    </IconAction>
                                                    {onRotateWebhookEntry && (
                                                        <IconAction
                                                            label={`Webhook 入口 ${plan.name}`}
                                                            size="icon-sm"
                                                            variant="outline"
                                                            aria-expanded={webhookOpen}
                                                            disabled={webhookBusy && webhookOpen}
                                                            onClick={() => toggleWebhookPanel(plan)}
                                                        >
                                                            <Webhook aria-hidden={true} />
                                                        </IconAction>
                                                    )}
                                                    <IconAction
                                                        label={`媒体策略 ${plan.name}`}
                                                        size="icon-sm"
                                                        variant="outline"
                                                        aria-expanded={editingPolicy}
                                                        onClick={() => {
                                                            if (editingPolicy) {
                                                                setEditingPolicyId(null);
                                                                return;
                                                            }
                                                            startEditingPolicy(plan);
                                                        }}
                                                    >
                                                        <SlidersHorizontal aria-hidden={true} />
                                                    </IconAction>
                                                    {onSaveKnowledgePolicy && (
                                                        <IconAction
                                                            label={messages.automation.knowledgePolicy.buttonLabel(plan.name)}
                                                            size="icon-sm"
                                                            variant="outline"
                                                            aria-expanded={editingKnowledgePolicy}
                                                            onClick={() => {
                                                                if (editingKnowledgePolicy) {
                                                                    setEditingKnowledgePolicyId(null);
                                                                    return;
                                                                }
                                                                startEditingKnowledgePolicy(plan);
                                                            }}
                                                        >
                                                            <Sparkles aria-hidden={true} />
                                                        </IconAction>
                                                    )}
                                                    {onDelete && (
                                                        <IconAction
                                                            label={confirmingDelete
                                                                ? `确认删除 ${plan.name}`
                                                                : `删除 ${plan.name}`}
                                                            size="icon-sm"
                                                            variant={confirmingDelete ? "destructive" : "outline"}
                                                            disabled={deleting || running || activating}
                                                            onClick={() => {
                                                                if (!confirmingDelete) {
                                                                    setConfirmingDeleteId(plan.id);
                                                                    return;
                                                                }
                                                                setConfirmingDeleteId(null);
                                                                void onDelete(plan);
                                                            }}
                                                        >
                                                            <Trash2 aria-hidden={true} />
                                                        </IconAction>
                                                    )}
                                                </div>
                                            </div>
                                            {confirmingDelete && (
                                                <p
                                                    role="status"
                                                    className="rounded-[var(--radius-control)] border border-dashed px-3 py-2 text-xs leading-5 text-muted-foreground"
                                                >
                                                    删除计划只移除采集配置与定时：已录入的条目、来源历史与媒体都保留。
                                                    再次点击该按钮确认删除，或点其它地方取消。
                                                </p>
                                            )}
                                            {webhookOpen && onRotateWebhookEntry && (
                                                <div className="flex flex-col gap-2 rounded-[var(--radius-control)] border bg-muted/30 p-3">
                                                    <p className="text-xs leading-5 text-muted-foreground">
                                                        入口给外部自动化调用：带上凭证与事件标识请求它，Cosmos 立刻为这个计划排一次采集。
                                                        凭证只在生成时显示一次；轮换会立即作废旧凭证。计划停用时入口会拒绝请求。
                                                    </p>
                                                    {plan.webhook ? (
                                                        <div className="flex flex-col gap-0.5">
                                                            <span className="text-xs text-muted-foreground">入口地址</span>
                                                            <code className="break-all rounded-sm border bg-card px-2 py-1 text-xs">
                                                                {entryAddress(plan.webhook.entryPath)}
                                                            </code>
                                                            <span className="text-xs text-muted-foreground">
                                                                凭证：{plan.webhook.credentialConfigured ? "已配置" : "缺失，请轮换"}
                                                            </span>
                                                        </div>
                                                    ) : (
                                                        <span className="text-xs text-muted-foreground">
                                                            这个计划还没有入口。生成后把它填进你的脚本或定时任务。
                                                        </span>
                                                    )}
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <Button
                                                            size="sm"
                                                            variant="outline"
                                                            disabled={webhookBusy}
                                                            onClick={() => void rotateWebhookEntry(plan)}
                                                        >
                                                            {plan.webhook ? "轮换入口" : "生成入口"}
                                                        </Button>
                                                        {plan.webhook && onRevokeWebhookEntry && (
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                disabled={webhookBusy}
                                                                onClick={() => void revokeWebhookEntry(plan)}
                                                            >
                                                                撤销入口
                                                            </Button>
                                                        )}
                                                    </div>
                                                    {webhookEntry?.planId === plan.id && (
                                                        <div
                                                            role="status"
                                                            className="flex flex-col gap-1 rounded-[var(--radius-control)] border border-dashed bg-card p-2"
                                                        >
                                                            <span className="text-xs font-medium">
                                                                凭证只显示这一次，请立即保存
                                                            </span>
                                                            <code className="break-all text-xs">{webhookEntry.credential}</code>
                                                            <span className="text-xs text-muted-foreground">调用示例</span>
                                                            <code className="break-all text-xs">
                                                                {webhookCallExample(webhookEntry.entryPath, webhookEntry.credential)}
                                                            </code>
                                                        </div>
                                                    )}
                                                    {webhookError && (
                                                        <span className="text-xs text-destructive">{webhookError}</span>
                                                    )}
                                                </div>
                                            )}
                                            {editingPolicy && (
                                                <MediaPolicyForm
                                                    planId={plan.id}
                                                    planName={plan.name}
                                                    form={policyForm}
                                                    onFormChange={setPolicyForm}
                                                    error={policyError}
                                                    onSubmit={() => submitPolicy(plan)}
                                                    onCancel={() => setEditingPolicyId(null)}
                                                />
                                            )}
                                            {editingKnowledgePolicy && onSaveKnowledgePolicy && (
                                                <KnowledgePolicyForm
                                                    planId={plan.id}
                                                    planName={plan.name}
                                                    form={knowledgePolicyForm}
                                                    onFormChange={setKnowledgePolicyForm}
                                                    error={knowledgePolicyError}
                                                    onSubmit={() => submitKnowledgePolicy(plan)}
                                                    onCancel={() => setEditingKnowledgePolicyId(null)}
                                                />
                                            )}
                                        </li>
                                    );
                                })}
                            </ul>
                        </div>
                    ))}
                </div>
            )}
            <MediaCleanupSection
                onPreviewMediaCleanup={onPreviewMediaCleanup}
                onConfirmMediaCleanup={onConfirmMediaCleanup}
                busy={cleanupBusy}
                preview={cleanupPreview}
                result={cleanupResult}
                error={cleanupError}
                onPreview={previewCleanup}
                onConfirm={confirmCleanup}
            />
            </section>
        </IconActionTooltipContext.Provider>
    );
}
