import { useEffect, useState } from "react";

import type { HttpCosmosClient, WorkspaceSummary } from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";

import { BlockPlaceholder } from "./shared";

type BoardWorkspaceListBlockProps = {
    client: Pick<HttpCosmosClient, "listWorkspaces">;
    limit: number;
    refreshToken: number;
    onOpenWorkspace?: (workspaceId: string) => void;
};

export type BoardWorkspaceListViewProps = {
    state: "loading" | "loaded" | "error";
    items: readonly WorkspaceSummary[];
    onOpenWorkspace?: (workspaceId: string) => void;
};

export function BoardWorkspaceListView({
    state,
    items,
    onOpenWorkspace,
}: BoardWorkspaceListViewProps) {
    if (state === "loading") {
        return <BlockPlaceholder text={messages.home.blocks.workspaceListLoading} />;
    }
    if (state === "error") {
        return <BlockPlaceholder text={messages.home.blocks.workspaceListError} />;
    }
    if (items.length === 0) {
        return <BlockPlaceholder text={messages.home.blocks.workspaceListEmpty} />;
    }
    return (
        <ul className="grid gap-1">
            {items.map((item) => {
                const isGenerating = item.activeGeneration?.status === "queued"
                    || item.activeGeneration?.status === "running";
                return (
                    <li key={item.id} data-workspace-id={item.id}>
                        <button
                            type="button"
                            onClick={() => onOpenWorkspace?.(item.id)}
                            className="flex w-full items-center justify-between gap-2 rounded-sm border bg-card px-3 py-2 text-left hover:bg-muted/40 focus-visible:border-ring focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                        >
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm">{item.title}</p>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                                <Badge variant="secondary">
                                    {messages.workspaces.kinds[item.kind]}
                                </Badge>
                                <Badge variant="outline">
                                    {messages.workspaces.freshness[item.freshness]}
                                </Badge>
                                {item.latestRevision ? (
                                    <Badge variant="secondary">
                                        {messages.home.blocks.workspaceListVersion(item.latestRevision.revision)}
                                    </Badge>
                                ) : null}
                                {isGenerating ? (
                                    <Badge variant="outline">
                                        {messages.home.blocks.workspaceListGenerating}
                                    </Badge>
                                ) : null}
                            </div>
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

export function BoardWorkspaceListBlock({
    client,
    limit,
    refreshToken,
    onOpenWorkspace,
}: BoardWorkspaceListBlockProps) {
    const [items, setItems] = useState<readonly WorkspaceSummary[]>([]);
    const [state, setState] = useState<"loading" | "loaded" | "error">("loading");

    useEffect(() => {
        let cancelled = false;
        client.listWorkspaces({ limit })
            .then((result) => {
                if (!cancelled) {
                    setItems(result.items);
                    setState("loaded");
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setState("error");
                }
            });
        return () => {
            cancelled = true;
        };
    }, [client, limit, refreshToken]);

    return (
        <BoardWorkspaceListView
            state={state}
            items={items}
            onOpenWorkspace={onOpenWorkspace}
        />
    );
}
