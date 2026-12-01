"use client";

import { BookOpen, Pin } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import type { DeepReadArtifactListItem } from "@cosmos/api-views";

import type { OrganizeClient } from "@/features/organize/model/organize-client";
import { messages } from "@/shared/copy/messages";
import { readError } from "@/shared/model/client";
import { useLiveTopic } from "@/shared/shell/live-provider";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { useToast } from "@/shared/ui/toast";

import { ItemBlock, SectionMessage, SectionShell } from "./section-parts";

const copy = messages.organize.artifacts;

export type ArtifactsNotice = {
    kind: "success" | "error";
    text: string;
};

export async function loadArtifactList(
    client: OrganizeClient,
): Promise<readonly DeepReadArtifactListItem[]> {
    return (await client.listDeepReadArtifacts({ limit: 50 })).items;
}

export async function pinArtifactToBoard(
    client: OrganizeClient,
    artifactId: string,
): Promise<void> {
    const board = await client.ensureDefaultBoard();
    await client.pinSpotlight({
        boardId: board.id,
        targetType: "artifact",
        targetId: artifactId,
    });
}

export function ArtifactsSectionContent({
    items,
    loading,
    error,
    notice,
    pinningId,
    onPin,
}: {
    items: readonly DeepReadArtifactListItem[];
    loading: boolean;
    error: string | null;
    notice: ArtifactsNotice | null;
    pinningId: string | null;
    onPin: (item: DeepReadArtifactListItem) => void;
}) {
    return (
        <SectionShell
            count={loading ? null : items.length}
            summary={copy.summary}
            title={messages.organize.tabs.artifacts}
        >
            {notice && (
                <div
                    role={notice.kind === "error" ? "alert" : "status"}
                    className={
                        notice.kind === "error"
                            ? "rounded-[var(--radius-card)] border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12px] text-destructive"
                            : "rounded-[var(--radius-card)] border border-border bg-card px-3 py-2 text-[12px] text-foreground"
                    }
                >
                    {notice.text}
                </div>
            )}
            {error ? (
                <SectionMessage kind="error">{error}</SectionMessage>
            ) : loading ? (
                <SectionMessage kind="loading">{messages.common.loading}</SectionMessage>
            ) : items.length === 0 ? (
                <SectionMessage kind="empty">{copy.empty}</SectionMessage>
            ) : (
                <ul className="flex flex-col">
                    {items.map((item) => {
                        const latest = item.latest;
                        const title = latest?.headline ?? item.storyTitle ?? item.storyId;
                        const reportHref = `/stories/${encodeURIComponent(item.storyId)}#story-deep-read`;
                        return (
                            <ItemBlock key={item.artifactId}>
                                <BookOpen
                                    aria-hidden
                                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                                    strokeWidth={1.75}
                                />
                                <div className="flex min-w-0 flex-1 flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className="truncate text-[14px] font-medium">
                                            {title}
                                        </span>
                                        {latest ? (
                                            <Badge variant="outline">
                                                {copy.versionLabel(latest.revision)}
                                            </Badge>
                                        ) : (
                                            <Badge variant="secondary">{copy.noRevision}</Badge>
                                        )}
                                        {item.activeStatus !== null && (
                                            <Badge variant="secondary">{copy.generating}</Badge>
                                        )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                                        {item.storyTitle !== null && latest !== null && (
                                            <span className="truncate">{item.storyTitle}</span>
                                        )}
                                        {latest !== null && (
                                            <span>
                                                {latest.provider} · {latest.model}
                                            </span>
                                        )}
                                        <span>{item.updatedAt.slice(0, 10)}</span>
                                    </div>
                                    {latest && latest.sourceStatus !== "current" && (
                                        <p className="text-[11px] text-muted-foreground">
                                            {copy.sourceStatuses[latest.sourceStatus]}
                                        </p>
                                    )}
                                </div>
                                <div className="flex shrink-0 flex-wrap items-center gap-2">
                                    <Link
                                        className="inline-flex h-7 items-center rounded-[min(var(--radius-md),12px)] border border-border bg-background px-2.5 text-[0.8rem] font-medium hover:bg-muted"
                                        href={reportHref}
                                    >
                                        {copy.openReport}
                                    </Link>
                                    {latest !== null && (
                                        <Button
                                            disabled={pinningId === item.artifactId}
                                            onClick={() => onPin(item)}
                                            size="sm"
                                            variant="outline"
                                        >
                                            <Pin data-icon="inline-start" />
                                            {copy.pinToBoard}
                                        </Button>
                                    )}
                                </div>
                            </ItemBlock>
                        );
                    })}
                </ul>
            )}
        </SectionShell>
    );
}

export function ArtifactsSection({ client }: { client: OrganizeClient }) {
    const toast = useToast();
    const [items, setItems] = useState<readonly DeepReadArtifactListItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<ArtifactsNotice | null>(null);
    const [pinningId, setPinningId] = useState<string | null>(null);

    const load = useCallback(async (): Promise<void> => {
        try {
            setItems(await loadArtifactList(client));
            setError(null);
        } catch (caught) {
            setError(`${copy.readFailed}：${readError(caught)}`);
        } finally {
            setLoading(false);
        }
    }, [client]);

    useEffect(() => {
        // 首次读取：load 内部先 await 再 setState，不会在渲染期间同步触发级联渲染。
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load();
    }, [load]);

    useLiveTopic("artifacts", () => {
        void load();
    });

    const handlePin = async (item: DeepReadArtifactListItem): Promise<void> => {
        setPinningId(item.artifactId);
        setNotice(null);
        try {
            await pinArtifactToBoard(client, item.artifactId);
            setNotice({ kind: "success", text: copy.pinned });
            toast.success({ title: copy.pinned });
        } catch (caught) {
            const detail = readError(caught);
            setNotice({ kind: "error", text: `${copy.pinFailed}：${detail}` });
            toast.error({ title: copy.pinFailed, description: detail });
        } finally {
            setPinningId(null);
        }
    };

    return (
        <ArtifactsSectionContent
            error={error}
            items={items}
            loading={loading}
            notice={notice}
            onPin={(item) => {
                void handlePin(item);
            }}
            pinningId={pinningId}
        />
    );
}
