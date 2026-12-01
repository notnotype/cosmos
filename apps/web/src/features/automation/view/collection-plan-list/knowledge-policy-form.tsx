import { useState } from "react";
import {
    knowledgePolicyLimits,
    knowledgePolicyTaskSchema,
    type CollectionPlanSnapshot,
    type KnowledgePolicyTask,
    type SourceKnowledgePolicy,
} from "@cosmos/api-views";

import {
    knowledgePolicyFormValues,
    parseKnowledgePolicyForm,
    type KnowledgePolicyFormValues,
} from "@/features/automation/model/knowledge-policy";
import { messages } from "@/shared/copy/messages";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type Props = {
    plan: CollectionPlanSnapshot;
    onSave: (plan: CollectionPlanSnapshot, policy: SourceKnowledgePolicy) => Promise<void>;
    onClose: () => void;
};

const copy = messages.automation.knowledgePolicy;

export function KnowledgePolicyForm({ plan, onSave, onClose }: Props) {
    const [form, setForm] = useState<KnowledgePolicyFormValues>(
        () => knowledgePolicyFormValues(plan.knowledgePolicy),
    );
    const [error, setError] = useState<string | null>(null);
    const planId = plan.id;
    const planName = plan.name;
    const onFormChange = setForm;
    const onCancel = onClose;

    const handleSubmit = async (): Promise<void> => {
        const parsed = parseKnowledgePolicyForm(form);
        if (!parsed.ok) {
            setError(parsed.message);
            return;
        }
        setError(null);
        try {
            await onSave(plan, parsed.policy);
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : copy.saveFailed);
        }
    };

    return (
        <form
            aria-label={copy.formLabel(planName)}
            className="flex flex-col gap-2 rounded-[var(--radius-control)] border bg-muted/30 p-3"
            onSubmit={(event) => {
                event.preventDefault();
                void handleSubmit();
            }}
        >
            <p className="text-xs text-muted-foreground">{copy.description}</p>
            <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                    <input
                        id={`knowledge-policy-enabled-${planId}`}
                        type="checkbox"
                        checked={form.enabled}
                        onChange={(event) => {
                            const checked = event.target.checked;
                            onFormChange((current) => ({
                                ...current,
                                enabled: checked,
                            }));
                        }}
                    />
                    {copy.enabledLabel}
                </label>
                <label
                    htmlFor={`knowledge-policy-task-${planId}`}
                    className="text-sm"
                >
                    {copy.taskLabel}
                </label>
                <select
                    id={`knowledge-policy-task-${planId}`}
                    value={form.task}
                    disabled={!form.enabled}
                    className="rounded-sm border bg-card px-2 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-50"
                    onChange={(event) => {
                        const nextTask = event.target.value as KnowledgePolicyTask;
                        onFormChange((current) => ({
                            ...current,
                            task: nextTask,
                        }));
                    }}
                >
                    {knowledgePolicyTaskSchema.options.map((task) => (
                        <option key={task} value={task}>
                            {copy.tasks[task]}
                        </option>
                    ))}
                </select>
                <label
                    htmlFor={`knowledge-policy-max-stories-${planId}`}
                    className="text-sm"
                >
                    {copy.maxStoriesLabel}
                </label>
                <Input
                    id={`knowledge-policy-max-stories-${planId}`}
                    type="number"
                    min={1}
                    max={knowledgePolicyLimits.maxStoriesPerRun}
                    step={1}
                    disabled={!form.enabled}
                    value={form.maxStoriesPerRun}
                    className="w-20"
                    onChange={(event) => {
                        const value = event.target.value;
                        onFormChange((current) => ({
                            ...current,
                            maxStoriesPerRun: value,
                        }));
                    }}
                />
                <label className="flex items-center gap-2 text-sm">
                    <input
                        id={`knowledge-policy-include-revised-${planId}`}
                        type="checkbox"
                        checked={form.includeRevised}
                        disabled={!form.enabled}
                        onChange={(event) => {
                            const checked = event.target.checked;
                            onFormChange((current) => ({
                                ...current,
                                includeRevised: checked,
                            }));
                        }}
                    />
                    {copy.includeRevisedLabel}
                </label>
            </div>
            {error && (
                <p
                    role="alert"
                    data-knowledge-policy-error="true"
                    className="text-xs text-destructive"
                >
                    {error}
                </p>
            )}
            <div className="flex items-center gap-2">
                <Button type="submit" size="sm" variant="outline">
                    {copy.save}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onCancel()}
                >
                    {copy.cancel}
                </Button>
            </div>
        </form>
    );
}
