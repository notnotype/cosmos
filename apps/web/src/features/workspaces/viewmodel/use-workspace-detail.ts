import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
    CosmosTransportError,
    type HttpCosmosClient,
    type WorkspaceBindingTargetType,
    type WorkspaceDetail,
    type WorkspaceInteractionState,
    type WorkspaceKind,
    type WorkspaceRevisionDetail,
} from "@cosmos/api-views";

import {
    bindingsEqual,
    parseRefreshPolicyDraft,
    refreshPolicyDraftDirty,
    removeBindingDraft,
    toBindingDrafts,
    toBindingInputs,
    toRefreshPolicyDraft,
    togglePrimaryAnchorDraft,
    upsertBindingDraft,
    type WorkspaceBindingDraft,
    type WorkspaceRefreshPolicyDraft,
} from "@/features/workspaces/model/workspace-helpers";
import { useWorkspaceGeneration } from "@/features/workspaces/viewmodel/use-workspace-generation";
import { useWorkspaceInteraction } from "@/features/workspaces/viewmodel/use-workspace-interaction";
import {
    searchWorkspaceBindingCandidates,
    type WorkspaceBindingCandidate,
} from "@/features/workspaces/viewmodel/workspace-candidates";
import { messages } from "@/shared/copy/messages";
import { useLiveTopic } from "@/shared/shell/live-provider";

export type WorkspaceDetailClient = Pick<
    HttpCosmosClient,
    | "getWorkspace"
    | "updateWorkspace"
    | "deleteWorkspace"
    | "replaceWorkspaceBindings"
    | "updateWorkspaceInteractionState"
    | "enqueueWorkspaceGeneration"
    | "getWorkspaceGeneration"
    | "cancelWorkspaceGeneration"
    | "getWorkspaceRevision"
    | "ensureDefaultBoard"
    | "pinSpotlight"
    | "listTopics"
    | "feed"
    | "search"
    | "listSavedViews"
>;

export function useWorkspaceDetail(workspaceId: string, api: WorkspaceDetailClient) {
    const [workspace, setWorkspace] = useState<WorkspaceDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [notFound, setNotFound] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [hasLiveUpdate, setHasLiveUpdate] = useState(false);

    // Metadata form draft
    const [titleDraft, setTitleDraft] = useState("");
    const [descriptionDraft, setDescriptionDraft] = useState("");
    const [kindDraft, setKindDraft] = useState<WorkspaceKind>("dossier");
    const [refreshPolicyDraft, setRefreshPolicyDraft] = useState<WorkspaceRefreshPolicyDraft>(
        () => toRefreshPolicyDraft(null),
    );
    const [savingMeta, setSavingMeta] = useState(false);
    const [metaError, setMetaError] = useState<string | null>(null);

    // Bindings draft
    const [bindingsDraft, setBindingsDraft] = useState<WorkspaceBindingDraft[]>([]);
    const [savingBindings, setSavingBindings] = useState(false);
    const [bindingsStatus, setBindingsStatus] = useState<string | null>(null);
    const [bindingsError, setBindingsError] = useState<string | null>(null);

    // Historical revision viewer
    const [selectedRevision, setSelectedRevision] = useState<number | null>(null);
    const [revisionDetail, setRevisionDetail] = useState<WorkspaceRevisionDetail | null>(null);
    const [loadingRevision, setLoadingRevision] = useState(false);
    const [revisionError, setRevisionError] = useState<string | null>(null);

    // Candidate search
    const [candidates, setCandidates] = useState<WorkspaceBindingCandidate[]>([]);
    const [searchingCandidates, setSearchingCandidates] = useState(false);

    // Spotlight pin + delete
    const [pinning, setPinning] = useState(false);
    const [pinnedNotice, setPinnedNotice] = useState<string | null>(null);
    const [pinError, setPinError] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);

    const mounted = useRef(true);

    const handleInteractionSaved = useCallback((saved: WorkspaceInteractionState) => {
        setWorkspace((prev) => (prev ? { ...prev, interactionState: saved } : prev));
    }, []);

    const interaction = useWorkspaceInteraction({
        workspaceId,
        api,
        committed: workspace?.interactionState ?? null,
        onSaved: handleInteractionSaved,
    });
    const { syncInteractionDraft, setInteractionMounted } = interaction;

    const metaDirty = useMemo(() => {
        if (!workspace) return false;
        return titleDraft !== workspace.title
            || descriptionDraft !== workspace.description
            || kindDraft !== workspace.kind
            || refreshPolicyDraftDirty(refreshPolicyDraft, workspace.refreshPolicy);
    }, [descriptionDraft, kindDraft, refreshPolicyDraft, titleDraft, workspace]);

    const bindingsDirty = useMemo(() => {
        if (!workspace) return false;
        return !bindingsEqual(bindingsDraft, workspace.bindings);
    }, [bindingsDraft, workspace]);

    const hasUnsavedChanges = metaDirty || bindingsDirty || interaction.interactionDirty;
    const unsavedRef = useRef(hasUnsavedChanges);
    useEffect(() => {
        unsavedRef.current = hasUnsavedChanges;
    }, [hasUnsavedChanges]);

    const applyWorkspaceData = useCallback((data: WorkspaceDetail, forceResetDrafts: boolean) => {
        setWorkspace(data);
        setNotFound(false);
        setError(null);
        setHasLiveUpdate(false);

        if (forceResetDrafts || !unsavedRef.current) {
            setTitleDraft(data.title);
            setDescriptionDraft(data.description);
            setKindDraft(data.kind);
            setRefreshPolicyDraft(toRefreshPolicyDraft(data.refreshPolicy));
            setBindingsDraft(toBindingDrafts(data.bindings));
            syncInteractionDraft(data.interactionState);
        }
    }, [syncInteractionDraft]);

    const reload = useCallback(async (forceResetDrafts = false): Promise<WorkspaceDetail | null> => {
        try {
            const data = await api.getWorkspace(workspaceId);
            if (!mounted.current) return null;
            applyWorkspaceData(data, forceResetDrafts);
            return data;
        } catch (caught) {
            if (!mounted.current) return null;
            if (caught instanceof CosmosTransportError && caught.status === 404) {
                setNotFound(true);
                setError(null);
            } else {
                setError(messages.workspaces.detail.loadFailed);
            }
            return null;
        }
    }, [api, applyWorkspaceData, workspaceId]);

    const handleGenerationCompleted = useCallback(async () => {
        const updated = await reload(false);
        if (updated && mounted.current) {
            setSelectedRevision(null);
            setRevisionDetail(null);
            setRevisionError(null);
        }
    }, [reload]);

    const handleTerminalReload = useCallback(async () => {
        await reload(false);
    }, [reload]);

    const generationState = useWorkspaceGeneration({
        workspaceId,
        api,
        hasBindings: (workspace?.bindings.length ?? 0) > 0,
        initialGeneration: workspace?.activeGeneration ?? null,
        onCompleted: handleGenerationCompleted,
        onTerminalReload: handleTerminalReload,
    });
    const { recoverFromStorage } = generationState;

    useEffect(() => {
        mounted.current = true;
        setInteractionMounted(true);
        let active = true;
        void api.getWorkspace(workspaceId).then(
            async (data) => {
                if (!active || !mounted.current) return;
                applyWorkspaceData(data, true);
                setLoading(false);
                await recoverFromStorage(data.activeGeneration);
            },
            (caught) => {
                if (!active || !mounted.current) return;
                if (caught instanceof CosmosTransportError && caught.status === 404) {
                    setNotFound(true);
                    setError(null);
                } else {
                    setError(messages.workspaces.detail.loadFailed);
                }
                setLoading(false);
            },
        );
        return () => {
            active = false;
            mounted.current = false;
            setInteractionMounted(false);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [api, applyWorkspaceData, recoverFromStorage, workspaceId]);

    useLiveTopic("workspaces", () => {
        if (unsavedRef.current) {
            setHasLiveUpdate(true);
            return;
        }
        void reload(false);
    });

    const resetMetadataDraft = useCallback(() => {
        if (!workspace) return;
        setTitleDraft(workspace.title);
        setDescriptionDraft(workspace.description);
        setKindDraft(workspace.kind);
        setRefreshPolicyDraft(toRefreshPolicyDraft(workspace.refreshPolicy));
        setMetaError(null);
    }, [workspace]);

    const resetDrafts = useCallback(() => {
        if (!workspace) return;
        setTitleDraft(workspace.title);
        setDescriptionDraft(workspace.description);
        setKindDraft(workspace.kind);
        setRefreshPolicyDraft(toRefreshPolicyDraft(workspace.refreshPolicy));
        setBindingsDraft(toBindingDrafts(workspace.bindings));
        syncInteractionDraft(workspace.interactionState);
        setMetaError(null);
        setBindingsError(null);
    }, [syncInteractionDraft, workspace]);

    const saveMetadata = useCallback(async (): Promise<boolean> => {
        if (!workspace) return false;
        const trimmedTitle = titleDraft.trim();
        if (!trimmedTitle) {
            setMetaError(messages.workspaces.form.titleRequired);
            return false;
        }
        const parsedPolicy = parseRefreshPolicyDraft(
            refreshPolicyDraft,
            workspace.refreshPolicy,
        );
        if (!parsedPolicy.ok) {
            setMetaError(parsedPolicy.error);
            return false;
        }
        const policyDirty = refreshPolicyDraftDirty(
            refreshPolicyDraft,
            workspace.refreshPolicy,
        );
        const titleChanged = trimmedTitle !== workspace.title;
        const descriptionChanged = descriptionDraft !== workspace.description;
        const kindChanged = kindDraft !== workspace.kind;
        if (!metaDirty || (!titleChanged && !descriptionChanged && !kindChanged && !policyDirty)) {
            setMetaError(null);
            return true;
        }
        setSavingMeta(true);
        setMetaError(null);
        try {
            const updated = await api.updateWorkspace(workspaceId, {
                expectedRevision: workspace.revision,
                ...(titleChanged ? { title: trimmedTitle } : {}),
                ...(descriptionChanged ? { description: descriptionDraft } : {}),
                ...(kindChanged ? { kind: kindDraft } : {}),
                ...(policyDirty ? { refreshPolicy: parsedPolicy.value } : {}),
            });
            if (!mounted.current) return true;
            setWorkspace(updated);
            setTitleDraft(updated.title);
            setDescriptionDraft(updated.description);
            setKindDraft(updated.kind);
            setRefreshPolicyDraft(toRefreshPolicyDraft(updated.refreshPolicy));
            return true;
        } catch (caught) {
            if (mounted.current) {
                setMetaError(
                    caught instanceof CosmosTransportError && caught.status === 409
                        ? messages.workspaces.form.revisionConflict
                        : messages.workspaces.form.saveFailed,
                );
            }
            return false;
        } finally {
            if (mounted.current) {
                setSavingMeta(false);
            }
        }
    }, [
        api,
        descriptionDraft,
        kindDraft,
        metaDirty,
        refreshPolicyDraft,
        titleDraft,
        workspace,
        workspaceId,
    ]);

    const deleteWorkspace = useCallback(async (): Promise<boolean> => {
        setDeleting(true);
        setError(null);
        try {
            await api.deleteWorkspace(workspaceId);
            return true;
        } catch (caught) {
            if (mounted.current) {
                setError(
                    caught instanceof CosmosTransportError && caught.status === 409
                        ? messages.workspaces.list.deleteConflict
                        : messages.workspaces.list.deleteFailed,
                );
            }
            return false;
        } finally {
            if (mounted.current) {
                setDeleting(false);
            }
        }
    }, [api, workspaceId]);

    const searchCandidates = useCallback(async (query: string): Promise<void> => {
        setSearchingCandidates(true);
        try {
            const items = await searchWorkspaceBindingCandidates(api, query);
            if (mounted.current) {
                setCandidates(items);
            }
        } finally {
            if (mounted.current) {
                setSearchingCandidates(false);
            }
        }
    }, [api]);

    const addBinding = useCallback((candidate: WorkspaceBindingCandidate) => {
        setBindingsStatus(null);
        setBindingsError(null);
        setBindingsDraft((prev) => upsertBindingDraft(prev, {
            targetType: candidate.targetType,
            targetId: candidate.targetId,
            isPrimaryAnchor: false,
            targetTitle: candidate.title,
            targetAvailable: true,
        }));
    }, []);

    const togglePrimaryBinding = useCallback((
        targetType: WorkspaceBindingTargetType,
        targetId: string,
    ) => {
        setBindingsStatus(null);
        setBindingsDraft((prev) => togglePrimaryAnchorDraft(prev, targetType, targetId));
    }, []);

    const removeBinding = useCallback((
        targetType: WorkspaceBindingTargetType,
        targetId: string,
    ) => {
        setBindingsStatus(null);
        setBindingsDraft((prev) => removeBindingDraft(prev, targetType, targetId));
    }, []);

    const saveBindings = useCallback(async (): Promise<boolean> => {
        if (!workspace) return false;
        setSavingBindings(true);
        setBindingsError(null);
        setBindingsStatus(null);
        try {
            const updated = await api.replaceWorkspaceBindings(workspaceId, {
                expectedRevision: workspace.revision,
                bindings: toBindingInputs(bindingsDraft),
            });
            if (!mounted.current) return true;
            setWorkspace(updated);
            setBindingsDraft(toBindingDrafts(updated.bindings));
            setBindingsStatus(messages.workspaces.bindings.saved);
            return true;
        } catch (caught) {
            if (mounted.current) {
                setBindingsError(
                    caught instanceof CosmosTransportError && caught.status === 409
                        ? messages.workspaces.form.revisionConflict
                        : messages.workspaces.bindings.saveFailed,
                );
            }
            return false;
        } finally {
            if (mounted.current) {
                setSavingBindings(false);
            }
        }
    }, [api, bindingsDraft, workspace, workspaceId]);

    const selectRevision = useCallback(async (revisionNumber: number): Promise<void> => {
        setSelectedRevision(revisionNumber);
        setRevisionError(null);
        if (workspace?.currentRevision?.revision === revisionNumber) {
            setRevisionDetail(workspace.currentRevision);
            return;
        }
        setLoadingRevision(true);
        try {
            const detail = await api.getWorkspaceRevision(workspaceId, revisionNumber);
            if (mounted.current) {
                setRevisionDetail(detail);
            }
        } catch {
            if (mounted.current) {
                setRevisionError(messages.workspaces.report.revisionLoadFailed);
            }
        } finally {
            if (mounted.current) {
                setLoadingRevision(false);
            }
        }
    }, [api, workspace, workspaceId]);

    const pinToSpotlight = useCallback(async (): Promise<void> => {
        setPinning(true);
        setPinError(null);
        setPinnedNotice(null);
        try {
            const board = await api.ensureDefaultBoard();
            await api.pinSpotlight({
                boardId: board.id,
                targetType: "workspace",
                targetId: workspaceId,
            });
            if (mounted.current) {
                setPinnedNotice(messages.workspaces.detail.pinnedToSpotlight);
            }
        } catch {
            if (mounted.current) {
                setPinError(messages.workspaces.detail.pinFailed);
            }
        } finally {
            if (mounted.current) {
                setPinning(false);
            }
        }
    }, [api, workspaceId]);

    const currentRevNum = workspace?.currentRevision?.revision ?? null;
    const activeRevisionNumber = selectedRevision ?? currentRevNum;
    const isHistoryRevision = selectedRevision !== null
        && currentRevNum !== null
        && selectedRevision !== currentRevNum;
    const displayedRevision = !isHistoryRevision
        ? (workspace?.currentRevision ?? null)
        : (revisionDetail?.revision === selectedRevision ? revisionDetail : null);

    return {
        workspace,
        loading,
        notFound,
        error,
        hasLiveUpdate,
        hasUnsavedChanges,
        reload: () => {
            setLoading(true);
            return reload(true).finally(() => {
                if (mounted.current) setLoading(false);
            });
        },
        resetDrafts,
        resetMetadataDraft,

        titleDraft,
        setTitleDraft,
        descriptionDraft,
        setDescriptionDraft,
        kindDraft,
        setKindDraft,
        refreshPolicyDraft,
        setRefreshPolicyDraft,
        metaDirty,
        savingMeta,
        metaError,
        saveMetadata,
        deleting,
        deleteWorkspace,

        bindingsDraft,
        bindingsDirty,
        savingBindings,
        bindingsStatus,
        bindingsError,
        candidates,
        searchingCandidates,
        searchCandidates,
        addBinding,
        togglePrimaryBinding,
        removeBinding,
        saveBindings,

        checklistDraft: interaction.checklistDraft,
        notesDraft: interaction.notesDraft,
        interactionDirty: interaction.interactionDirty,
        savingInteraction: interaction.savingInteraction,
        interactionStatus: interaction.interactionStatus,
        interactionError: interaction.interactionError,
        addChecklist: interaction.addChecklist,
        toggleChecklist: interaction.toggleChecklist,
        removeChecklist: interaction.removeChecklist,
        updateNotes: interaction.updateNotes,
        saveInteractionState: interaction.saveInteractionState,

        generation: generationState.generation,
        generationActive: generationState.active,
        canCancelGeneration: generationState.canCancel,
        cancellingGeneration: generationState.cancelling,
        generationError: generationState.generationError,
        startGeneration: generationState.startGeneration,
        cancelGeneration: generationState.cancelGeneration,

        selectedRevisionNumber: activeRevisionNumber,
        isHistoryRevision,
        displayedRevision,
        loadingRevision,
        revisionError,
        selectRevision,

        pinning,
        pinnedNotice,
        pinError,
        pinToSpotlight,
    };
}
