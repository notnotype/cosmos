import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
    CosmosTransportError,
    workspaceGenerationRequestSchema,
    type HttpCosmosClient,
    type WorkspaceGeneration,
    type WorkspaceGenerationRequest,
} from "@cosmos/api-views";

import {
    isWorkspaceGenerationActive,
} from "@/features/workspaces/model/workspace-helpers";
import { messages } from "@/shared/copy/messages";

export type WorkspaceGenerationClient = Pick<
    HttpCosmosClient,
    | "enqueueWorkspaceGeneration"
    | "getWorkspaceGeneration"
    | "cancelWorkspaceGeneration"
>;

const pendingGenerationSchema = z.object({
    version: z.literal(1),
    key: z.string().min(1),
    request: workspaceGenerationRequestSchema,
    runId: z.string().min(1).nullable(),
}).strict();

type PendingGeneration = z.infer<typeof pendingGenerationSchema>;

export function workspaceGenerationStorageKey(workspaceId: string): string {
    return `cosmos.workspace-synthesis.v1:${encodeURIComponent(workspaceId)}`;
}

export function useWorkspaceGeneration(options: {
    workspaceId: string;
    api: WorkspaceGenerationClient;
    hasBindings: boolean;
    initialGeneration: WorkspaceGeneration | null;
    onCompleted: () => Promise<void>;
    onTerminalReload: () => Promise<void>;
}) {
    const {
        workspaceId,
        api,
        hasBindings,
        initialGeneration,
        onCompleted,
        onTerminalReload,
    } = options;

    const [generationState, setGeneration] = useState<WorkspaceGeneration | null>(null);
    const generation = generationState ?? initialGeneration;
    const [sending, setSending] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [generationError, setGenerationError] = useState<string | null>(null);
    const [pollAttempt, setPollAttempt] = useState(0);
    const pendingRef = useRef<PendingGeneration | null>(null);
    const mounted = useRef(true);
    const storageKey = workspaceGenerationStorageKey(workspaceId);

    const persistPending = useCallback((record: PendingGeneration | null): void => {
        try {
            if (typeof sessionStorage === "undefined") {
                pendingRef.current = record;
                return;
            }
            if (record) {
                sessionStorage.setItem(storageKey, JSON.stringify(record));
            } else {
                sessionStorage.removeItem(storageKey);
            }
            pendingRef.current = record;
        } catch {
            pendingRef.current = record;
        }
    }, [storageKey]);

    const sendRequest = useCallback(async (record: PendingGeneration): Promise<void> => {
        persistPending(record);
        setSending(true);
        setGenerationError(null);
        try {
            const value = await api.enqueueWorkspaceGeneration(
                workspaceId,
                record.request,
                record.key,
            );
            persistPending(
                isWorkspaceGenerationActive(value) ? { ...record, runId: value.runId } : null,
            );
            if (!mounted.current) return;
            setGeneration(value);
            setPollAttempt((prev) => prev + 1);
            if (value.status === "completed") {
                await onCompleted();
            } else if (!isWorkspaceGenerationActive(value)) {
                await onTerminalReload();
            }
        } catch (caught) {
            if (!mounted.current) return;
            if (caught instanceof CosmosTransportError) {
                if (caught.status === 409) {
                    persistPending(null);
                    setGenerationError(messages.workspaces.generation.conflict);
                    await onTerminalReload();
                    return;
                }
                if (caught.status === 400) {
                    persistPending(null);
                    setGenerationError(
                        hasBindings
                            ? messages.workspaces.generation.errors.invalid_configuration
                            : messages.workspaces.generation.emptySources,
                    );
                    return;
                }
            }
            persistPending(null);
            setGenerationError(messages.workspaces.generation.startFailed);
        } finally {
            if (mounted.current) {
                setSending(false);
            }
        }
    }, [api, hasBindings, onCompleted, onTerminalReload, persistPending, workspaceId]);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);


    const recoverFromStorage = useCallback(async (
        serverActive: WorkspaceGeneration | null,
    ): Promise<void> => {
        let record: PendingGeneration | null = null;
        try {
            if (typeof sessionStorage !== "undefined") {
                const raw = sessionStorage.getItem(storageKey);
                record = raw === null ? null : pendingGenerationSchema.parse(JSON.parse(raw));
                pendingRef.current = record;
            }
        } catch {
            record = null;
            persistPending(null);
        }

        if (record?.runId) {
            try {
                const value = await api.getWorkspaceGeneration(workspaceId, record.runId);
                if (!mounted.current) return;
                setGeneration(value);
                if (!isWorkspaceGenerationActive(value)) {
                    persistPending(null);
                }
                if (value.status === "completed") {
                    await onCompleted();
                }
                return;
            } catch {
                if (!mounted.current) return;
                setGenerationError(messages.workspaces.generation.readFailed);
                return;
            }
        }

        if (record) {
            await sendRequest(record);
            return;
        }

        if (mounted.current) {
            setGeneration(serverActive);
        }
    }, [api, onCompleted, persistPending, sendRequest, storageKey, workspaceId]);

    const runId = generation?.runId;
    const active = isWorkspaceGenerationActive(generation);

    useEffect(() => {
        if (!runId || !active) return;
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout>;
        const poll = async () => {
            try {
                const value = await api.getWorkspaceGeneration(workspaceId, runId);
                if (cancelled || !mounted.current) return;
                setGeneration(value);
                if (isWorkspaceGenerationActive(value)) {
                    timer = setTimeout(() => void poll(), 1000);
                    return;
                }
                persistPending(null);
                if (value.status === "completed") {
                    await onCompleted();
                } else {
                    await onTerminalReload();
                }
            } catch {
                if (!cancelled && mounted.current) {
                    setGenerationError(messages.workspaces.generation.readFailed);
                }
            }
        };
        timer = setTimeout(() => void poll(), 1000);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [active, api, onCompleted, onTerminalReload, persistPending, pollAttempt, runId, workspaceId]);

    const startGeneration = useCallback(async (request: WorkspaceGenerationRequest = {}) => {
        if (sending || isWorkspaceGenerationActive(generation)) {
            return;
        }
        if (!hasBindings) {
            setGenerationError(messages.workspaces.generation.emptySources);
            return;
        }
        const key = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
        await sendRequest({
            version: 1,
            key,
            request,
            runId: null,
        });
    }, [generation, hasBindings, sendRequest, sending]);

    const cancelGeneration = useCallback(async () => {
        if (!generation?.runId || !isWorkspaceGenerationActive(generation) || sending || cancelling) {
            return;
        }
        setCancelling(true);
        setGenerationError(null);
        try {
            const value = await api.cancelWorkspaceGeneration(workspaceId, generation.runId);
            persistPending(null);
            if (!mounted.current) return;
            setGeneration(value);
            await onTerminalReload();
        } catch {
            if (mounted.current) {
                setGenerationError(messages.workspaces.detail.cancelFailed);
            }
        } finally {
            if (mounted.current) {
                setCancelling(false);
            }
        }
    }, [api, cancelling, generation, onTerminalReload, persistPending, sending, workspaceId]);

    return {
        generation,
        sending,
        cancelling,
        active: active || sending,
        canCancel: active && !sending,
        generationError,
        clearGenerationError: () => setGenerationError(null),
        recoverFromStorage,
        startGeneration,
        cancelGeneration,
    };
}
