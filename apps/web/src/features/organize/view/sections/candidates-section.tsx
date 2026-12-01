"use client";

import { Check, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import type { StoryAgentCandidateListItem, StoryAgentTask } from "@cosmos/api-views";

import type { OrganizeClient } from "@/features/organize/model/organize-client";
import { messages } from "@/shared/copy/messages";
import { readError } from "@/shared/model/client";
import { useLiveTopic } from "@/shared/shell/live-provider";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { useToast } from "@/shared/ui/toast";

import { ItemBlock, SectionMessage, SectionShell } from "./section-parts";

const copy = messages.organize.candidates;

export type CandidateFilter = "pending" | "accepted" | "rejected" | "all";

const FILTER_OPTIONS: readonly CandidateFilter[] = ["pending", "accepted", "rejected", "all"];

const TASK_LABELS: Record<StoryAgentTask, string> = copy.tasks;

export type CandidatesNotice = {
    kind: "success" | "error";
    text: string;
};

export async function loadCandidateList(
    client: OrganizeClient,
    filter: CandidateFilter,
): Promise<readonly StoryAgentCandidateListItem[]> {
    const response = await client.listStoryAgentCandidatesGlobal(
        filter === "all" ? { limit: 50 } : { status: filter, limit: 50 },
    );
    return response.items;
}

export async function decideCandidateItem(
    client: OrganizeClient,
    candidateId: string,
    decision: "accept" | "reject",
): Promise<void> {
    await client.decideStoryAgentCandidate(candidateId, decision);
}

export function isCandidateAcceptDisabled(
    item: StoryAgentCandidateListItem,
    decidingId: string | null,
): boolean {
    return (
        decidingId === item.candidate.id ||
        item.candidate.proposal.task === "story.review-content-quality" ||
        (item.sourceStatus !== undefined && item.sourceStatus !== "current")
    );
}

function truncateSummary(text: string, maxLength = 180): string {
    const trimmed = text.trim();
    if (trimmed.length <= maxLength) {
        return trimmed;
    }
    return `${trimmed.slice(0, maxLength)}…`;
}

function ProposalSummaryPreview({ item }: { item: StoryAgentCandidateListItem }) {
    const proposal = item.candidate.proposal;
    if (proposal.task === "story.summarize") {
        return (
            <div className="flex flex-col gap-0.5 text-[12px]">
                <span className="font-medium text-foreground">{proposal.title}</span>
                <p className="text-muted-foreground">{truncateSummary(proposal.summary)}</p>
            </div>
        );
    }
    if (proposal.task === "story.extract-relations") {
        return (
            <p className="text-[12px] text-muted-foreground">
                {copy.relationCount(proposal.relations.length)}
            </p>
        );
    }
    return (
        <p className="text-[12px] text-muted-foreground">
            {copy.findingCount(proposal.findings.length)}
        </p>
    );
}

export function CandidatesSectionContent({
    items,
    loading,
    error,
    notice,
    filter,
    decidingId,
    onFilterChange,
    onDecide,
}: {
    items: readonly StoryAgentCandidateListItem[];
    loading: boolean;
    error: string | null;
    notice: CandidatesNotice | null;
    filter: CandidateFilter;
    decidingId: string | null;
    onFilterChange: (next: CandidateFilter) => void;
    onDecide: (candidateId: string, decision: "accept" | "reject") => void;
}) {
    return (
        <SectionShell
            count={loading ? null : items.length}
            summary={copy.summary}
            title={messages.organize.tabs.candidates}
        >
            <div className="flex flex-wrap items-center gap-2">
                {FILTER_OPTIONS.map((option) => (
                    <Button
                        aria-pressed={filter === option}
                        key={option}
                        onClick={() => onFilterChange(option)}
                        size="sm"
                        variant={filter === option ? "default" : "outline"}
                    >
                        {copy.filterLabels[option]}
                    </Button>
                ))}
            </div>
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
                        const storyHref = `/stories/${encodeURIComponent(item.candidate.storyId)}`;
                        const isQuality =
                            item.candidate.proposal.task === "story.review-content-quality";
                        const isStale =
                            item.sourceStatus !== undefined && item.sourceStatus !== "current";
                        return (
                            <ItemBlock key={item.candidate.id}>
                                <Sparkles
                                    aria-hidden
                                    className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                                    strokeWidth={1.75}
                                />
                                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <Link
                                            className="truncate text-[14px] font-medium hover:text-primary hover:underline"
                                            href={storyHref}
                                        >
                                            {item.storyTitle ?? item.candidate.storyId}
                                        </Link>
                                        <Link
                                            className="text-[12px] text-primary underline-offset-4 hover:underline"
                                            href={storyHref}
                                        >
                                            {copy.openStory}
                                        </Link>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                                        <Badge variant="outline">
                                            {TASK_LABELS[item.candidate.proposal.task]}
                                        </Badge>
                                        <Badge variant="secondary">
                                            {copy.statuses[item.status]}
                                        </Badge>
                                        <span>
                                            {item.candidate.provider} · {item.candidate.model}
                                        </span>
                                        <span>{item.candidate.createdAt.slice(0, 10)}</span>
                                    </div>
                                    <ProposalSummaryPreview item={item} />
                                    {isStale && (
                                        <p role="status" className="text-[11px] text-destructive">
                                            {copy.sourceStaleHint}
                                        </p>
                                    )}
                                    {isQuality && (
                                        <p className="text-[11px] text-muted-foreground">
                                            {copy.qualityHint}
                                        </p>
                                    )}
                                </div>
                                {item.status === "pending" && (
                                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                                        <Button
                                            disabled={isCandidateAcceptDisabled(item, decidingId)}
                                            onClick={() => onDecide(item.candidate.id, "accept")}
                                            size="sm"
                                        >
                                            <Check data-icon="inline-start" />
                                            {copy.accept}
                                        </Button>
                                        <Button
                                            disabled={decidingId === item.candidate.id}
                                            onClick={() => onDecide(item.candidate.id, "reject")}
                                            size="sm"
                                            variant="outline"
                                        >
                                            <X data-icon="inline-start" />
                                            {copy.reject}
                                        </Button>
                                    </div>
                                )}
                            </ItemBlock>
                        );
                    })}
                </ul>
            )}
        </SectionShell>
    );
}

export function CandidatesSection({ client }: { client: OrganizeClient }) {
    const toast = useToast();
    const [filter, setFilter] = useState<CandidateFilter>("pending");
    const [items, setItems] = useState<readonly StoryAgentCandidateListItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<CandidatesNotice | null>(null);
    const [decidingId, setDecidingId] = useState<string | null>(null);
    const requestSeqRef = useRef(0);

    const load = useCallback(
        async (activeFilter: CandidateFilter): Promise<void> => {
            const seq = ++requestSeqRef.current;
            setLoading(true);
            try {
                const loaded = await loadCandidateList(client, activeFilter);
                if (requestSeqRef.current !== seq) {
                    return;
                }
                setItems(loaded);
                setError(null);
            } catch (caught) {
                if (requestSeqRef.current !== seq) {
                    return;
                }
                setError(`${copy.readFailed}：${readError(caught)}`);
            } finally {
                if (requestSeqRef.current === seq) {
                    setLoading(false);
                }
            }
        },
        [client],
    );

    useEffect(() => {
        // load 内部先 await 再 setState，并用 requestSeqRef 丢弃过期筛选响应。
        // eslint-disable-next-line react-hooks/set-state-in-effect
        void load(filter);
    }, [filter, load]);

    useLiveTopic("candidates", () => {
        void load(filter);
    });

    const handleDecide = async (
        candidateId: string,
        decision: "accept" | "reject",
    ): Promise<void> => {
        setDecidingId(candidateId);
        setNotice(null);
        try {
            await decideCandidateItem(client, candidateId, decision);
            const text = decision === "accept" ? copy.accepted : copy.rejected;
            setNotice({ kind: "success", text });
            toast.success({ title: text });
            await load(filter);
        } catch (caught) {
            const detail = readError(caught);
            setNotice({ kind: "error", text: `${copy.decideFailed}：${detail}` });
            toast.error({ title: copy.decideFailed, description: detail });
        } finally {
            setDecidingId(null);
        }
    };

    return (
        <CandidatesSectionContent
            decidingId={decidingId}
            error={error}
            filter={filter}
            items={items}
            loading={loading}
            notice={notice}
            onDecide={(candidateId, decision) => {
                void handleDecide(candidateId, decision);
            }}
            onFilterChange={setFilter}
        />
    );
}
