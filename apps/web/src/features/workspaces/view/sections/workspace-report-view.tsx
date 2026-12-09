"use client";

import { useState } from "react";
import type {
    EvidenceRefContract,
    WorkspaceChecklistItem,
    WorkspaceKind,
    WorkspaceRevisionDetail,
    WorkspaceRevisionSummary,
} from "@cosmos/api-views";

import { ContentBlockReader, DeepReadEvidence } from "@/features/story";
import {
    formatWorkspaceCostAmount,
    workspaceKindLabel,
} from "@/features/workspaces/model/workspace-helpers";
import { WorkspaceCustomHtmlView } from "@/features/workspaces/view/sections/workspace-custom-html-view";
import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogTrigger } from "@/shared/ui/dialog";

const copy = messages.workspaces.report;

export type WorkspaceReportViewProps = {
    kind: WorkspaceKind;
    revision: WorkspaceRevisionDetail | null;
    revisions: readonly WorkspaceRevisionSummary[];
    selectedRevisionNumber: number | null;
    isHistoryRevision: boolean;
    loadingRevision: boolean;
    revisionError: string | null;
    checklist?: readonly WorkspaceChecklistItem[];
    evidenceApi: Parameters<typeof DeepReadEvidence>[0]["api"];
    onSelectRevision: (revision: number) => void;
    onSelectEvidence?: (evidence: EvidenceRefContract) => void;
};

function SectionLayout({
    kind,
    revision,
    onEvidence,
}: {
    kind: WorkspaceKind;
    revision: WorkspaceRevisionDetail;
    onEvidence: (evidence: EvidenceRefContract) => void;
}) {
    const containerClass = kind === "timeline"
        ? "relative space-y-6 border-l-2 border-border pl-5"
        : kind === "brief"
            ? "grid gap-3 md:grid-cols-2"
            : "space-y-4";

    return (
        <div className={containerClass} data-workspace-template={kind}>
            {revision.sections.map((section, sectionIndex) => {
                const sectionClass = kind === "timeline"
                    ? "relative rounded-[var(--radius-card)] border border-border bg-card p-4"
                    : kind === "brief"
                        ? "rounded-[var(--radius-control)] border border-border bg-card/80 p-4"
                        : kind === "learning"
                            ? "rounded-[var(--radius-card)] border border-border bg-paper p-5"
                            : "rounded-[var(--radius-card)] border border-border bg-card p-5";

                return (
                    <section className={sectionClass} key={section.id}>
                        {kind === "timeline" && (
                            <span
                                aria-hidden
                                className="absolute -left-[27px] top-5 size-2.5 rounded-full border-2 border-primary bg-background"
                            />
                        )}
                        <div className="mb-3 flex flex-wrap items-center gap-2">
                            {kind === "learning" && (
                                <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                                    {String(sectionIndex + 1).padStart(2, "0")}
                                </span>
                            )}
                            <h4 className="font-semibold text-[15px]">{section.heading}</h4>
                            {section.kind === "opinion" ? (
                                <Badge
                                    className="border border-[var(--marker)]/30 bg-[var(--marker-soft)] text-[var(--marker)]"
                                    variant="outline"
                                >
                                    {copy.agentOpinion}
                                </Badge>
                            ) : (
                                <Badge variant="secondary">{copy.factBadge}</Badge>
                            )}
                        </div>
                        <ContentBlockReader assets={[]} blocks={section.blocks} />
                        {section.evidence.length > 0 && (
                            <div className="mt-3 flex flex-wrap gap-2">
                                {section.evidence.map((ev, index) => (
                                    <DialogTrigger
                                        key={`${ev.entryRevisionId}:${ev.representationVersion}:${ev.blockId ?? ""}:${index}`}
                                        onClick={() => onEvidence(ev)}
                                        render={<Button size="sm" variant="outline" />}
                                    >
                                        {copy.evidenceLabel(index + 1)}
                                    </DialogTrigger>
                                ))}
                            </div>
                        )}
                    </section>
                );
            })}
        </div>
    );
}
export type WorkspaceReportContentProps = Omit<WorkspaceReportViewProps, "evidenceApi"> & {
    onEvidence: (evidence: EvidenceRefContract) => void;
};

export function WorkspaceReportContent({
    kind,
    revision,
    revisions,
    selectedRevisionNumber,
    isHistoryRevision,
    loadingRevision,
    revisionError,
    checklist,
    onSelectRevision,
    onEvidence,
}: WorkspaceReportContentProps) {
    const doneCount = checklist?.filter((item) => item.done).length ?? 0;

    return (
        <section className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
                <h2 className="text-[15px] font-medium">{copy.sectionTitle}</h2>
                {revisions.length > 0 && (
                    <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
                        <span>{copy.versionLabel}</span>
                        <select
                            aria-label={copy.versionLabel}
                            className="h-8 rounded-[var(--radius-control)] border border-border bg-background px-2 text-[13px] text-foreground"
                            onChange={(event) => onSelectRevision(Number(event.target.value))}
                            value={selectedRevisionNumber ?? revisions[0]?.revision ?? ""}
                        >
                            {revisions.map((item) => (
                                <option key={item.id} value={item.revision}>
                                    {copy.versionOption(item.revision)}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
            </div>

            {loadingRevision && (
                <p className="text-[13px] text-muted-foreground" role="status">
                    {copy.loadingRevision}
                </p>
            )}

            {revisionError && (
                <div
                    className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                    role="alert"
                >
                    {revisionError}
                </div>
            )}

            {!loadingRevision && !revision && !revisionError && (
                <div className="rounded-[var(--radius-card)] border border-dashed border-border px-4 py-10 text-center">
                    <p className="text-[13px] font-medium">{copy.emptyTitle}</p>
                    <p className="mx-auto mt-1 max-w-md text-[12px] leading-5 text-muted-foreground">
                        {copy.emptyDescription}
                    </p>
                </div>
            )}

            {revision && (
                <article
                    className="min-w-0 space-y-5 [overflow-wrap:anywhere]"
                    data-workspace-revision={revision.revision}
                >
                    <header className="space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                            <Badge variant="secondary">{workspaceKindLabel(kind)}</Badge>
                            <Badge variant="outline">
                                {isHistoryRevision ? copy.historyVersion : copy.currentVersion}
                            </Badge>
                            {kind === "learning" && checklist && checklist.length > 0 && (
                                <Badge variant="outline">
                                    {`${doneCount}/${checklist.length}`}
                                </Badge>
                            )}
                        </div>
                        <h3 className="font-display text-xl font-semibold">
                            {revision.headline}
                        </h3>
                        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                            <div>
                                <dt className="inline">{copy.generatedAt}: </dt>
                                <dd className="inline">
                                    <time dateTime={revision.createdAt}>
                                        {revision.createdAt}
                                    </time>
                                </dd>
                            </div>
                            <div>
                                <dt className="inline">{copy.modelLabel}: </dt>
                                <dd className="inline">
                                    {revision.provider} / {revision.model}
                                </dd>
                            </div>
                            {revision.usage && (
                                <div>
                                    <dt className="inline">{copy.tokensLabel}: </dt>
                                    <dd className="inline">{revision.usage.totalTokens}</dd>
                                </div>
                            )}
                            {revision.cost && (
                                <div>
                                    <dt className="inline">{copy.costLabel}: </dt>
                                    <dd className="inline">
                                        {formatWorkspaceCostAmount(revision.cost.total)}{" "}
                                        {revision.cost.currency}
                                    </dd>
                                </div>
                            )}
                        </dl>
                    </header>

                    {revision.renderMode === "custom_html" && revision.customPage ? (
                        <WorkspaceCustomHtmlView
                            customPage={revision.customPage}
                            key={revision.id}
                            onEvidence={onEvidence}
                            revision={revision}
                            showHeadline={false}
                        />
                    ) : (
                        <SectionLayout
                            kind={kind}
                            onEvidence={onEvidence}
                            revision={revision}
                        />
                    )}
                </article>
            )}
        </section>
    );
}

export function WorkspaceReportView({
    evidenceApi,
    onSelectEvidence,
    ...props
}: WorkspaceReportViewProps) {
    const [evidence, setEvidence] = useState<EvidenceRefContract | null>(null);

    const handleEvidence = (item: EvidenceRefContract) => {
        setEvidence(item);
        onSelectEvidence?.(item);
    };

    return (
        <Dialog onOpenChange={(open) => { if (!open) setEvidence(null); }}>
            <WorkspaceReportContent {...props} onEvidence={handleEvidence} />
            {evidence && (
                <DeepReadEvidence
                    api={evidenceApi}
                    evidence={evidence}
                    key={`${evidence.entryRevisionId}:${evidence.representationVersion}:${evidence.blockId ?? ""}`}
                />
            )}
        </Dialog>
    );
}
