import { useCallback, useEffect, useRef, useState } from "react";
import {
    CosmosTransportError,
    type CreateWorkspaceCommand,
    type HttpCosmosClient,
    type WorkspaceDetail,
    type WorkspaceKind,
    type WorkspaceSummary,
} from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";
import { useLiveTopic } from "@/shared/shell/live-provider";

export type WorkspacesListClient = Pick<
    HttpCosmosClient,
    "listWorkspaces" | "createWorkspace" | "deleteWorkspace"
>;

export type WorkspaceCreateResult =
    | { ok: true; workspace: WorkspaceDetail }
    | { ok: false; error: string };

export function useWorkspacesList(api: WorkspacesListClient) {
    const [items, setItems] = useState<WorkspaceSummary[]>([]);
    const [kindFilter, setKindFilter] = useState<"all" | WorkspaceKind>("all");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);
    const load = useCallback(async (showSpinner: boolean): Promise<void> => {
        try {
            const response = await api.listWorkspaces(
                kindFilter === "all" ? {} : { kind: kindFilter },
            );
            if (!mounted.current) return;
            setItems(response.items);
            setError(null);
        } catch {
            if (!mounted.current) return;
            if (showSpinner) {
                setError(messages.workspaces.list.loadFailed);
            }
        } finally {
            if (showSpinner && mounted.current) {
                setLoading(false);
            }
        }
    }, [api, kindFilter]);

    useEffect(() => {
        let active = true;
        void api.listWorkspaces(kindFilter === "all" ? {} : { kind: kindFilter }).then(
            (response) => {
                if (!active || !mounted.current) return;
                setItems(response.items);
                setError(null);
                setLoading(false);
            },
            () => {
                if (!active || !mounted.current) return;
                setError(messages.workspaces.list.loadFailed);
                setLoading(false);
            },
        );
        return () => {
            active = false;
        };
    }, [api, kindFilter]);

    useLiveTopic("workspaces", () => {
        void load(false);
    });

    const createWorkspace = useCallback(async (
        input: CreateWorkspaceCommand,
    ): Promise<WorkspaceCreateResult> => {
        setCreating(true);
        try {
            const workspace = await api.createWorkspace(input);
            await load(true);
            return { ok: true, workspace };
        } catch {
            return { ok: false, error: messages.workspaces.form.saveFailed };
        } finally {
            if (mounted.current) {
                setCreating(false);
            }
        }
    }, [api, load]);

    const deleteWorkspace = useCallback(async (workspaceId: string): Promise<boolean> => {
        setDeletingId(workspaceId);
        setError(null);
        try {
            await api.deleteWorkspace(workspaceId);
            if (mounted.current) {
                setItems((prev) => prev.filter((item) => item.id !== workspaceId));
            }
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
                setDeletingId(null);
            }
        }
    }, [api]);

    return {
        items,
        kindFilter,
        setKindFilter: (next: "all" | WorkspaceKind) => {
            setLoading(true);
            setKindFilter(next);
        },
        loading,
        error,
        creating,
        deletingId,
        reload: () => {
            setLoading(true);
            return load(true);
        },
        createWorkspace,
        deleteWorkspace,
    };
}
