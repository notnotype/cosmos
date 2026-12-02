"use client";

import { useState } from "react";
import { workspaceLimits, type WorkspaceChecklistItem } from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";

const copy = messages.workspaces.interaction;

export type WorkspaceInteractionPanelProps = {
    checklist: readonly WorkspaceChecklistItem[];
    notes: string;
    dirty: boolean;
    saving: boolean;
    statusMessage: string | null;
    errorMessage: string | null;
    onAddChecklist: (text: string) => void;
    onToggleChecklist: (id: string) => void;
    onRemoveChecklist: (id: string) => void;
    onChangeNotes: (notes: string) => void;
    onSave: () => void;
};

export function WorkspaceInteractionPanel({
    checklist,
    notes,
    dirty,
    saving,
    statusMessage,
    errorMessage,
    onAddChecklist,
    onToggleChecklist,
    onRemoveChecklist,
    onChangeNotes,
    onSave,
}: WorkspaceInteractionPanelProps) {
    const [newItemText, setNewItemText] = useState("");

    const handleAdd = () => {
        const trimmed = newItemText.trim();
        if (!trimmed) return;
        onAddChecklist(trimmed);
        setNewItemText("");
    };

    return (
        <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-card p-4">
            <div className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[14px] font-medium">{copy.sectionTitle}</h2>
                    <div className="flex items-center gap-2">
                        {dirty && <Badge variant="outline">{copy.unsaved}</Badge>}
                        <Button
                            disabled={saving || !dirty}
                            onClick={onSave}
                            size="sm"
                            type="button"
                            variant={dirty ? "default" : "outline"}
                        >
                            {saving ? copy.saving : copy.save}
                        </Button>
                    </div>
                </div>
                <p className="text-[12px] text-muted-foreground">{copy.persistenceHint}</p>
            </div>

            {errorMessage && (
                <p className="text-[12px] text-destructive" role="alert">
                    {errorMessage}
                </p>
            )}
            {statusMessage && !errorMessage && !dirty && (
                <p className="text-[12px] text-muted-foreground" role="status">
                    {statusMessage}
                </p>
            )}

            <div className="space-y-2">
                <h3 className="text-[13px] font-medium">{copy.checklistTitle}</h3>
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        handleAdd();
                    }}
                >
                    <Input
                        aria-label={copy.checklistTitle}
                        maxLength={workspaceLimits.maxChecklistTextLength}
                        onChange={(event) => setNewItemText(event.target.value)}
                        placeholder={copy.checklistPlaceholder}
                        value={newItemText}
                    />
                    <Button
                        disabled={
                            !newItemText.trim()
                            || checklist.length >= workspaceLimits.maxChecklistItems
                        }
                        size="sm"
                        type="submit"
                        variant="outline"
                    >
                        {copy.checklistAdd}
                    </Button>
                </form>

                {checklist.length === 0 ? (
                    <p className="text-[12px] text-muted-foreground">{copy.checklistEmpty}</p>
                ) : (
                    <ul className="space-y-1.5">
                        {checklist.map((item) => (
                            <li
                                className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border/70 px-2.5 py-1.5"
                                key={item.id}
                            >
                                <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-[13px]">
                                    <input
                                        checked={item.done}
                                        className="size-4 accent-[var(--primary)]"
                                        onChange={() => onToggleChecklist(item.id)}
                                        type="checkbox"
                                    />
                                    <span
                                        className={
                                            item.done
                                                ? "truncate text-muted-foreground line-through"
                                                : "truncate"
                                        }
                                    >
                                        {item.text}
                                    </span>
                                </label>
                                <Button
                                    aria-label={copy.checklistRemove}
                                    onClick={() => onRemoveChecklist(item.id)}
                                    size="xs"
                                    type="button"
                                    variant="ghost"
                                >
                                    {copy.checklistRemove}
                                </Button>
                            </li>
                        ))}
                    </ul>
                )}
            </div>

            <div className="space-y-2 border-t border-border pt-3">
                <label className="block text-[13px] font-medium" htmlFor="workspace-notes-input">
                    {copy.notesTitle}
                </label>
                <Textarea
                    id="workspace-notes-input"
                    maxLength={workspaceLimits.maxNotesLength}
                    onChange={(event) => onChangeNotes(event.target.value)}
                    placeholder={copy.notesPlaceholder}
                    rows={5}
                    value={notes}
                />
            </div>
        </section>
    );
}
