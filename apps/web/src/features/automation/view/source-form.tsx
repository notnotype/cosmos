import type {FormEventHandler} from "react";
import type {UseFormReturn} from "react-hook-form";
import {RotateCcw} from "lucide-react";

import type { ConnectionInstance } from "@cosmos/contracts";

import {
    SOURCE_FORM_DEFAULTS,
    fieldPresentation,
    operationPresentation,
    type ManifestField,
    type ProbeState,
    type SourceDefinitionState,
    type SourceFormValues,
    readManifestFields,
    sourceFormSchema,
    toConfigFromFields,
    validateManifestFields,
} from "@/features/automation/model/source-form-schema";
import {Badge} from "@/shared/ui/badge";
import {Button} from "@/shared/ui/button";
import {
    Card,
    CardContent,
    CardDescription,
    CardFooter,
    CardHeader,
    CardTitle,
} from "@/shared/ui/card";
import {
    Field,
    FieldDescription,
    FieldError,
    FieldGroup,
    FieldLabel,
} from "@/shared/ui/field";
import {Input} from "@/shared/ui/input";

type SourceFormProps = {
    form: UseFormReturn<SourceFormValues>;
    /** 在 Dialog 内展示时去掉外层 Card 标题，避免模态框内嵌套一层页面面板。 */
    embedded?: boolean;
    definitionState: SourceDefinitionState;
    /** 当前选中的来源定义 ref；未选中或目录里没有时表单不渲染字段。 */
    selectedDefinitionRef: string;
    onSelectDefinition: (ref: string) => void;
    /** 当前选中的操作 id；决定渲染哪一组配置字段（`operationIds` 只有一个时不显示选择器）。 */
    selectedOperationId: string;
    onSelectOperation: (operationId: string) => void;
    onSubmit: FormEventHandler<HTMLFormElement>;
    onTest: () => void;
    probeState: ProbeState;
    onRetryDefinition: () => void;
    /** 可绑定的连接（ADR-0017）；空列表时只显示「不绑定」。 */
    connections: readonly ConnectionInstance[];
};

export function SourceForm({
    form,
    definitionState,
    selectedDefinitionRef,
    onSelectDefinition,
    selectedOperationId,
    onSelectOperation,
    onSubmit,
    onTest,
    probeState,
    onRetryDefinition,
    connections,
    embedded = false,
}: SourceFormProps) {
    const manifests = definitionState.status === "ready" ? definitionState.manifests : [];
    const manifest = manifests.find((item) => item.ref === selectedDefinitionRef) ?? null;
    const operationIds = manifest?.operationIds ?? [];
    const fields = manifest ? readManifestFields(manifest, selectedOperationId) : [];

    const content = (
        <>
            {!embedded && (
                <CardHeader>
                    <CardTitle>新建采集计划</CardTitle>
                    <CardDescription>
                        一个计划 = 一个采集目标 + 它自己的频率、媒体预算与游标。先选来源定义，
                        再按它的声明填配置；可先测试未保存配置，再保存为停用计划。
                    </CardDescription>
                </CardHeader>
            )}
            {definitionState.status === "error" ? (
                <CardContent className="flex flex-col gap-3">
                    <div
                        role="alert"
                        className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-sm leading-6 text-destructive"
                    >
                        无法读取来源定义：{definitionState.message}
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={onRetryDefinition}
                    >
                        <RotateCcw data-icon="inline-start" />
                        重试读取
                    </Button>
                </CardContent>
            ) : definitionState.status === "loading" ? (
                <CardContent>
                    <p className="text-sm leading-6 text-muted-foreground" role="status">
                        正在读取来源定义…
                    </p>
                </CardContent>
            ) : (
                <form onSubmit={onSubmit}>
                    <CardContent>
                        <FieldGroup>
                            <Field>
                                <FieldLabel htmlFor="source-definition">来源定义</FieldLabel>
                                <select
                                    id="source-definition"
                                    className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                                    value={selectedDefinitionRef}
                                    onChange={(event) => onSelectDefinition(event.target.value)}
                                >
                                    {manifests.map((item) => (
                                        <option key={item.ref} value={item.ref}>
                                            {item.displayName}
                                        </option>
                                    ))}
                                </select>
                                <FieldDescription>
                                    {manifest?.description ?? "目录里没有可用的来源定义。"}
                                </FieldDescription>
                            </Field>
                            {operationIds.length > 1 && (
                                <Field>
                                    <FieldLabel htmlFor="source-operation">操作</FieldLabel>
                                    <select
                                        id="source-operation"
                                        className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                                        value={selectedOperationId}
                                        onChange={(event) => onSelectOperation(event.target.value)}
                                    >
                                        {operationIds.map((operationId) => (
                                            <option key={operationId} value={operationId}>
                                                {operationPresentation[operationId] ?? operationId}
                                            </option>
                                        ))}
                                    </select>
                                    <FieldDescription>
                                        同一个来源定义可以有多个操作，配置字段按操作声明展示。
                                    </FieldDescription>
                                </Field>
                            )}
                            <Field data-invalid={Boolean(form.formState.errors.name)}>
                                <FieldLabel htmlFor="source-name">名称</FieldLabel>
                                <Input
                                    id="source-name"
                                    aria-invalid={Boolean(form.formState.errors.name)}
                                    {...form.register("name")}
                                />
                                <FieldError errors={[form.formState.errors.name]} />
                            </Field>
                            {manifest && manifest.auth.kind !== "none" && (
                                <div
                                    role="status"
                                    data-source-auth={manifest.auth.kind}
                                    className="flex flex-wrap items-center gap-2 rounded-[var(--radius-control)] border bg-muted/40 p-3 text-xs leading-5"
                                >
                                    <Badge variant="secondary">需要认证</Badge>
                                    <span>
                                        {manifest.auth.label ?? "该来源需要外部登录态"}
                                        {manifest.auth.secretRefRequired ? "（需要凭据）" : ""}
                                        ：在「连接」里绑定后即可复用，这里不填凭证。
                                    </span>
                                </div>
                            )}
                            {fields.map((field) => {
                                const presentation = fieldPresentation[field.name];
                                const error = form.formState.errors.config?.[field.name];
                                return (
                                    <Field
                                        key={field.name}
                                        data-invalid={Boolean(error)}
                                    >
                                        <FieldLabel htmlFor={`source-config-${field.name}`}>
                                            {presentation?.label ?? field.name}
                                            {!field.required && <span className="text-muted-foreground">（可选）</span>}
                                        </FieldLabel>
                                        {field.kind === "select" ? (
                                            <select
                                                id={`source-config-${field.name}`}
                                                className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                                                aria-invalid={Boolean(error)}
                                                {...form.register(`config.${field.name}` as const)}
                                            >
                                                {/* 必填枚举也留一个空选项：静默取第一个值会让用户
                                                    在没选的情况下采集成另一种模式（如 Bilibili 的热门 vs 动态）。 */}
                                                <option value="">
                                                    {field.required ? "请选择…" : "（未选择）"}
                                                </option>
                                                {field.options.map((option) => (
                                                    <option key={option} value={option}>
                                                        {presentation?.optionLabels?.[option] ?? option}
                                                    </option>
                                                ))}
                                            </select>
                                        ) : (
                                            <Input
                                                id={`source-config-${field.name}`}
                                                type={field.kind === "number" ? "number" : presentation?.type ?? "text"}
                                                placeholder={presentation?.placeholder}
                                                aria-invalid={Boolean(error)}
                                                {...form.register(`config.${field.name}` as const)}
                                            />
                                        )}
                                        {presentation?.description && (
                                            <FieldDescription>{presentation.description}</FieldDescription>
                                        )}
                                        <FieldError errors={[error]} />
                                    </Field>
                                );
                            })}
                            <Field data-invalid={Boolean(form.formState.errors.scheduleIntervalMinutes)}>
                                <FieldLabel htmlFor="source-schedule-interval">
                                    定时抓取间隔（分钟）<span className="text-muted-foreground">（可选）</span>
                                </FieldLabel>
                                <Input
                                    id="source-schedule-interval"
                                    type="number"
                                    placeholder="30"
                                    aria-invalid={Boolean(form.formState.errors.scheduleIntervalMinutes)}
                                    {...form.register("scheduleIntervalMinutes")}
                                />
                                <FieldDescription>
                                    保存后按此间隔自动抓取；留空表示不自动抓取。
                                </FieldDescription>
                                <FieldError errors={[form.formState.errors.scheduleIntervalMinutes]} />
                            </Field>
                            <Field>
                                <FieldLabel htmlFor="source-connection">
                                    连接<span className="text-muted-foreground">（可选）</span>
                                </FieldLabel>
                                <select
                                    id="source-connection"
                                    className="h-9 rounded-lg border border-input bg-background px-2 text-sm"
                                    {...form.register("connectionId")}
                                >
                                    <option value="">不绑定连接</option>
                                    {connections.map((connection) => (
                                        <option key={connection.id} value={connection.id}>
                                            {connection.name}（{connection.connectorId}）
                                        </option>
                                    ))}
                                </select>
                                <FieldDescription>
                                    绑定后可复用该连接的登录状态；同一连接下可以建多个计划。
                                </FieldDescription>
                            </Field>
                            <ProbeFeedback probeState={probeState} />
                        </FieldGroup>
                    </CardContent>
                    <CardFooter className="flex-wrap gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={probeState.status === "running" || form.formState.isSubmitting}
                            onClick={onTest}
                        >
                            {probeState.status === "running" ? "测试中…" : "测试配置"}
                        </Button>
                        <Button type="submit" disabled={form.formState.isSubmitting || !manifest}>
                            {form.formState.isSubmitting ? "保存中…" : "保存计划（停用）"}
                        </Button>
                    </CardFooter>
                </form>
            )}
        </>
    );

    return embedded ? content : <Card>{content}</Card>;
}

function ProbeFeedback({probeState}: {probeState: ProbeState}) {
    if (probeState.status === "idle") {
        return null;
    }
    if (probeState.status === "running") {
        return (
            <div
                role="status"
                className="rounded-[var(--radius-control)] border bg-muted/40 p-3 text-sm leading-6"
            >
                正在抓取一页真实内容进行测试，这可能需要几秒钟…
            </div>
        );
    }
    if (probeState.status === "timeout") {
        return (
            <div
                role="alert"
                className="rounded-[var(--radius-control)] border border-amber-500/40 bg-amber-500/10 p-3 text-sm leading-6"
            >
                测试超时：探测任务仍在执行。可以稍后再次点击“测试配置”。
            </div>
        );
    }
    if (probeState.status === "failed") {
        return (
            <div
                role="alert"
                className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-sm leading-6 text-destructive"
            >
                测试失败：{probeState.message}
            </div>
        );
    }
    const {result} = probeState;
    return (
        <div
            role="status"
            className="flex flex-col gap-2 rounded-[var(--radius-control)] border bg-muted/40 p-3 text-sm leading-6"
        >
            <div className="flex items-center gap-2">
                <Badge variant="secondary">测试成功</Badge>
                <span>
                    抓取到 {result.itemCount} 条内容，耗时 {(result.durationMs / 1000).toFixed(1)} 秒。
                </span>
            </div>
            {result.sampleTitles.length > 0 && (
                <ul className="ml-4 list-disc space-y-1">
                    {result.sampleTitles.map((title) => (
                        <li key={title} className="min-w-0 break-words">
                            {title}
                        </li>
                    ))}
                </ul>
            )}
            {result.nextCursorAvailable && (
                <span className="text-muted-foreground">
                    来源还有更多内容，保存并启用后可持续分页抓取。
                </span>
            )}
        </div>
    );
}
