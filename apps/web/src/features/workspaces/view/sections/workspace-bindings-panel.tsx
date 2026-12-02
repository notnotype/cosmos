"use client";

import { useState } from "react";
import {
    workspaceLimits,
    type WorkspaceBindingTargetType,
} from "@cosmos/api-views";

import type { WorkspaceBindingDraft } from "@/features/workspaces/model/workspace-helpers";
import type { WorkspaceBindingCandidate } from "@/features/workspaces/viewmodel/workspace-candidates";
import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

const copy = messages.workspaces.bindings;

export type WorkspaceBindingsPanelProps = {
    bindings: readonly WorkspaceBindingDraft[];
    dirty: boolean;
    saving: boolean;
    statusMessage: string | null;
    errorMessage: string | null;
    candidates: readonly WorkspaceBindingCandidate[];
    searching: boolean;
    onSearch: (query: string) => void;
    onAdd: (candidate: WorkspaceBindingCandidate) => void;
    onTogglePrimary: (targetType: WorkspaceBindingTargetType, targetId: string) => void;
    onRemove: (targetType: WorkspaceBindingTargetType, targetId: string) => void;
    onSave: () => void;
};

export function WorkspaceBindingsPanel({
    bindings,
    dirty,
    saving,
    statusMessage,
    errorMessage,
    candidates,
    searching,
    onSearch,
    onAdd,
    onTogglePrimary,
    onRemove,
    onSave,
}: WorkspaceBindingsPanelProps) {
    const [query, setQuery] = useState("");
    const [hasSearched, setHasSearched] = useState(false);

    const limitReached = bindings.length >= workspaceLimits.maxBindings;
    const boundKeys = new Set(
        bindings.map((item) => `${item.targetType}:${item.targetId}`),
    );

    const triggerSearch = (nextQuery: string) => {
        setHasSearched(true);
        onSearch(nextQuery);
    };

    return (
        <section className="space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[14px] font-medium">{copy.sectionTitle}</h2>
                <Button
                    disabled={!dirty || saving}
                    onClick={onSave}
                    size="sm"
                    variant={dirty ? "default" : "outline"}
                >
                    {saving ? copy.saving : copy.save}
                </Button>
            </div>

            {errorMessage && (
                <p className="text-[12px] text-destructive" role="alert">
                    {errorMessage}
                </p>
            )}
            {statusMessage && !errorMessage && (
                <p className="text-[12px] text-muted-foreground" role="status">
                    {statusMessage}
                </p>
            )}
            {limitReached && (
                <p className="text-[12px] text-muted-foreground">
                    {copy.limitReached(workspaceLimits.maxBindings)}
                </p>
            )}

            {bindings.length === 0 ? (
                <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 text-[12px] text-muted-foreground">
                    {copy.empty}
                </p>
            ) : (
                <ul className="space-y-2">
                    {bindings.map((item) => (
                        <li
                            className="flex flex-col gap-1.5 rounded-[var(--radius-control)] border border-border p-2.5"
                            key={`${item.targetType}:${item.targetId}`}
                        >
                            <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge variant="secondary">
                                            {copy.targetTypes[item.targetType]}
                                        </Badge>
                                        {item.isPrimaryAnchor && (
                                            <Badge variant="default">
                                                {copy.primaryAnchor}
                                            </Badge>
                                        )}
                                        {!item.targetAvailable && (
                                            <Badge variant="destructive">
                                                {copy.unavailable}
                                            </Badge>
                                        )}
                                    </div>
                                    <p className="truncate text-[13px] font-medium">
                                        {item.targetTitle ?? copy.unavailable}
                                    </p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    onClick={() => onTogglePrimary(item.targetType, item.targetId)}
                                    size="xs"
                                    type="button"
                                    variant="outline"
                                >
                                    {item.isPrimaryAnchor
                                        ? copy.unsetPrimaryAnchor
                                        : copy.setPrimaryAnchor}
                                </Button>
                                <Button
                                    onClick={() => onRemove(item.targetType, item.targetId)}
                                    size="xs"
                                    type="button"
                                    variant="ghost"
                                >
                                    {copy.remove}
                                </Button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            <div className="space-y-2 border-t border-border pt-3">
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        triggerSearch(query);
                    }}
                >
                    <Input
                        aria-label={copy.searchPlaceholder}
                        onChange={(event) => setQuery(event.target.value)}
                        onFocus={() => {
                            if (!hasSearched) {
                                triggerSearch(query);
                            }
                        }}
                        placeholder={copy.searchPlaceholder}
                        value={query}
                    />
                    <Button disabled={searching} size="sm" type="submit" variant="outline">
                        {searching ? copy.searching : copy.add}
                    </Button>
                </form>

                {hasSearched && (
                    <div className="max-h-56 space-y-1.5 overflow-y-auto">
                        {searching ? (
                            <p className="text-[12px] text-muted-foreground">{copy.searching}</p>
                        ) : candidates.length === 0 ? (
                            <p className="text-[12px] text-muted-foreground">
                                {copy.noSearchResults}
                            </p>
                        ) : (
                            candidates.map((candidate) => {
                                const key = `${candidate.targetType}:${candidate.targetId}`;
                                const isAdded = boundKeys.has(key);
                                return (
                                    <div
                                        className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border/70 px-2.5 py-1.5"
                                        key={key}
                                    >
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5">
                                                <Badge variant="outline">
                                                    {copy.targetTypes[candidate.targetType]}
                                                </Badge>
                                                <span className="truncate text-[13px]">
                                                    {candidate.title}
                                                </span>
                                            </div>
                                        </div>
                                        <Button
                                            disabled={isAdded || limitReached}
                                            onClick={() => onAdd(candidate)}
                                            size="xs"
                                            type="button"
                                            variant="outline"
                                        >
                                            {isAdded ? copy.added : copy.add}
                                        </Button>
                                    </div>
                                );
                            })
                        )}
                    </div>
                )}
            </div>
        </section>
    );
}
