import {
    WORKSPACE_REFRESH_PRESETS,
    type WorkspaceRefreshPolicyDraft,
} from "@/features/workspaces/model/workspace-helpers";
import { messages } from "@/shared/copy/messages";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type Props = {
    draft: WorkspaceRefreshPolicyDraft;
    onChange: (next: WorkspaceRefreshPolicyDraft) => void;
    idPrefix: string;
    disabled?: boolean;
};

const copy = messages.workspaces.refreshPolicy;
const MAX_REFRESH_MINUTES = 44_640;

export function WorkspaceRefreshPolicyFields({
    draft,
    onChange,
    idPrefix,
    disabled = false,
}: Props) {
    const enabledId = `${idPrefix}-refresh-enabled`;
    const intervalId = `${idPrefix}-refresh-interval`;
    const staleOnlyId = `${idPrefix}-refresh-stale-only`;

    return (
        <div className="space-y-3 rounded-[var(--radius-control)] border border-border bg-muted/30 p-3">
            <span className="block text-[13px] font-medium">{copy.sectionLabel}</span>

            <label className="flex items-center gap-2 text-[13px]" htmlFor={enabledId}>
                <input
                    checked={draft.enabled}
                    disabled={disabled}
                    id={enabledId}
                    onChange={(event) => {
                        onChange({
                            ...draft,
                            enabled: event.target.checked,
                        });
                    }}
                    type="checkbox"
                />
                <span>{copy.enabledLabel}</span>
            </label>

            {draft.enabled && (
                <div className="space-y-3 border-t border-border/60 pt-3">
                    <div className="flex flex-wrap gap-1.5">
                        {WORKSPACE_REFRESH_PRESETS.map((preset) => {
                            const active = draft.intervalMinutes.trim() === String(preset.minutes);
                            return (
                                <Button
                                    disabled={disabled}
                                    key={preset.key}
                                    onClick={() => {
                                        onChange({
                                            ...draft,
                                            intervalMinutes: String(preset.minutes),
                                        });
                                    }}
                                    size="xs"
                                    type="button"
                                    variant={active ? "secondary" : "outline"}
                                >
                                    {copy.presets[preset.key]}
                                </Button>
                            );
                        })}
                    </div>

                    <div className="space-y-1.5">
                        <label className="block text-[13px] font-medium" htmlFor={intervalId}>
                            {copy.intervalLabel}
                        </label>
                        <Input
                            className="w-32"
                            disabled={disabled}
                            id={intervalId}
                            max={MAX_REFRESH_MINUTES}
                            min={1}
                            onChange={(event) => {
                                onChange({
                                    ...draft,
                                    intervalMinutes: event.target.value,
                                });
                            }}
                            step={1}
                            type="number"
                            value={draft.intervalMinutes}
                        />
                        <p className="text-[12px] text-muted-foreground">{copy.intervalHint}</p>
                    </div>

                    <div className="space-y-1">
                        <label className="flex items-center gap-2 text-[13px]" htmlFor={staleOnlyId}>
                            <input
                                checked={draft.onlyWhenStale}
                                disabled={disabled}
                                id={staleOnlyId}
                                onChange={(event) => {
                                    onChange({
                                        ...draft,
                                        onlyWhenStale: event.target.checked,
                                    });
                                }}
                                type="checkbox"
                            />
                            <span>{copy.onlyWhenStaleLabel}</span>
                        </label>
                        <p className="text-[12px] text-muted-foreground">
                            {copy.onlyWhenStaleHint}
                        </p>
                    </div>
                </div>
            )}
        </div>
    );
}
