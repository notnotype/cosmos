import { useCallback, useMemo, useRef, useState } from "react";
import {
    CosmosTransportError,
    type HttpCosmosClient,
    type WorkspaceChecklistItem,
    type WorkspaceInteractionState,
} from "@cosmos/api-views";

import {
    appendChecklistItem,
    checklistEqual,
    removeChecklistItem,
    toggleChecklistItem,
} from "@/features/workspaces/model/workspace-helpers";
import { messages } from "@/shared/copy/messages";

export type WorkspaceInteractionClient = Pick<
    HttpCosmosClient,
    "updateWorkspaceInteractionState"
>;

export function useWorkspaceInteraction(options: {
    workspaceId: string;
    api: WorkspaceInteractionClient;
    committed: WorkspaceInteractionState | null;
    onSaved: (saved: WorkspaceInteractionState) => void;
}) {
    const { workspaceId, api, committed, onSaved } = options;

    const [checklistDraft, setChecklistDraft] = useState<WorkspaceChecklistItem[]>([]);
    const [notesDraft, setNotesDraft] = useState("");
    const [savingInteraction, setSavingInteraction] = useState(false);
    const [interactionStatus, setInteractionStatus] = useState<string | null>(null);
    const [interactionError, setInteractionError] = useState<string | null>(null);
    const mounted = useRef(true);

    const interactionDirty = useMemo(() => {
        if (!committed) return false;
        return notesDraft !== committed.notes
            || !checklistEqual(checklistDraft, committed.checklist);
    }, [checklistDraft, committed, notesDraft]);

    const syncInteractionDraft = useCallback((state: WorkspaceInteractionState) => {
        setChecklistDraft(state.checklist);
        setNotesDraft(state.notes);
        setInteractionError(null);
    }, []);

    const addChecklist = useCallback((text: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        const id = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `chk-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const nowIso = new Date().toISOString();
        setChecklistDraft((prev) => appendChecklistItem(prev, text, id, nowIso));
    }, []);

    const toggleChecklist = useCallback((id: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        const nowIso = new Date().toISOString();
        setChecklistDraft((prev) => toggleChecklistItem(prev, id, nowIso));
    }, []);

    const removeChecklist = useCallback((id: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        setChecklistDraft((prev) => removeChecklistItem(prev, id));
    }, []);

    const updateNotes = useCallback((value: string) => {
        setInteractionStatus(null);
        setInteractionError(null);
        setNotesDraft(value);
    }, []);

    const saveInteractionState = useCallback(async (): Promise<boolean> => {
        if (!committed) return false;
        setSavingInteraction(true);
        setInteractionError(null);
        setInteractionStatus(null);
        try {
            const saved = await api.updateWorkspaceInteractionState(workspaceId, {
                expectedRevision: committed.revision,
                notes: notesDraft,
                checklist: checklistDraft,
            });
            if (!mounted.current) return true;
            onSaved(saved);
            setChecklistDraft(saved.checklist);
            setNotesDraft(saved.notes);
            setInteractionStatus(messages.workspaces.interaction.saved);
            return true;
        } catch (caught) {
            if (mounted.current) {
                setInteractionError(
                    caught instanceof CosmosTransportError && caught.status === 409
                        ? messages.workspaces.interaction.conflict
                        : messages.workspaces.interaction.saveFailed,
                );
            }
            return false;
        } finally {
            if (mounted.current) {
                setSavingInteraction(false);
            }
        }
    }, [api, checklistDraft, committed, notesDraft, onSaved, workspaceId]);

    return {
        checklistDraft,
        notesDraft,
        interactionDirty,
        savingInteraction,
        interactionStatus,
        interactionError,
        syncInteractionDraft,
        addChecklist,
        toggleChecklist,
        removeChecklist,
        updateNotes,
        saveInteractionState,
        setInteractionMounted: (value: boolean) => {
            mounted.current = value;
        },
    };
}
