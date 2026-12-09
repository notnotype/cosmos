"use client";

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import type {
    EvidenceRefContract,
    WorkspaceCustomPage,
    WorkspaceRevisionDetail,
} from "@cosmos/api-views";

import {
    buildCustomHtmlSrcDoc,
    CUSTOM_HTML_HEIGHT_DEFAULT,
    isValidCustomHtmlSandboxToken,
    parseCustomHtmlHeightMessage,
    type CustomHtmlAppearance,
} from "@/features/workspaces/model/custom-html-sandbox";
import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { DialogTrigger } from "@/shared/ui/dialog";

const reportCopy = messages.workspaces.report;
const customCopy = messages.workspaces.customPage;

export type WorkspaceCustomHtmlViewProps = {
    revision: WorkspaceRevisionDetail;
    customPage: WorkspaceCustomPage;
    onEvidence: (evidence: EvidenceRefContract) => void;
    showHeadline?: boolean;
};

export type WorkspaceCustomHtmlContentProps = WorkspaceCustomHtmlViewProps & {
    srcDoc: string;
    height: number;
    iframeRef?: RefObject<HTMLIFrameElement | null>;
};

export function WorkspaceCustomHtmlContent({
    revision,
    customPage,
    srcDoc,
    height,
    iframeRef,
    onEvidence,
    showHeadline = true,
}: WorkspaceCustomHtmlContentProps) {
    return (
        <div className="space-y-4" data-workspace-render-mode="custom_html">
            <div className="space-y-3 rounded-[var(--radius-card)] border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline">{customCopy.isolatedBadge}</Badge>
                    <span className="text-[12px] font-medium text-muted-foreground">
                        {customCopy.summaryLabel}
                    </span>
                    <span className="text-[12px] text-muted-foreground">
                        {customCopy.isolatedHint}
                    </span>
                </div>

                {showHeadline && (
                    <h4 className="font-semibold text-[15px]">{revision.headline}</h4>
                )}

                <p className="text-[13px] leading-6 text-foreground">{customPage.summary}</p>

                {customPage.evidence.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                        {customPage.evidence.map((ev, index) => (
                            <DialogTrigger
                                key={`${ev.entryRevisionId}:${ev.representationVersion}:${ev.blockId ?? ""}:${index}`}
                                onClick={() => onEvidence(ev)}
                                render={<Button size="sm" variant="outline" />}
                            >
                                {reportCopy.evidenceLabel(index + 1)}
                            </DialogTrigger>
                        ))}
                    </div>
                )}
            </div>

            <iframe
                ref={iframeRef}
                title={revision.headline}
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                srcDoc={srcDoc}
                style={{ height: `${height}px` }}
                className="w-full rounded-md border border-border bg-background"
                data-testid="workspace-custom-html-iframe"
            />
        </div>
    );
}

function readDocumentAppearance(): CustomHtmlAppearance {
    if (typeof document === "undefined") {
        return "light";
    }
    return document.documentElement.getAttribute("data-cosmos-appearance") === "dark"
        ? "dark"
        : "light";
}

function subscribeDocumentAppearance(onStoreChange: () => void): () => void {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
        return () => {};
    }
    const observer = new MutationObserver(onStoreChange);
    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["data-cosmos-appearance"],
    });
    return () => observer.disconnect();
}

function buildSandboxToken(reactId: string, revisionId: string): string {
    const safeReact = reactId.replace(/[^a-zA-Z0-9_-]/g, "") || "frame";
    const safeRev = revisionId.replace(/[^a-zA-Z0-9_-]/g, "") || "rev";
    const candidate = `sb_${safeReact}_${safeRev}`.slice(0, 64);
    return isValidCustomHtmlSandboxToken(candidate) ? candidate : "sb_default_frame";
}

export function WorkspaceCustomHtmlView({
    revision,
    customPage,
    onEvidence,
    showHeadline = true,
}: WorkspaceCustomHtmlViewProps) {
    const iframeRef = useRef<HTMLIFrameElement>(null);
    const reactId = useId();
    const token = useMemo(
        () => buildSandboxToken(reactId, revision.id),
        [reactId, revision.id],
    );
    const [measuredHeights, setMeasuredHeights] = useState<Record<string, number>>({});
    const height = measuredHeights[revision.id] ?? CUSTOM_HTML_HEIGHT_DEFAULT;
    const appearance = useSyncExternalStore(
        subscribeDocumentAppearance,
        readDocumentAppearance,
        (): CustomHtmlAppearance => "light",
    );

    useEffect(() => {
        if (typeof window === "undefined") {
            return;
        }
        const handleMessage = (event: MessageEvent) => {
            const nextHeight = parseCustomHtmlHeightMessage(
                event,
                iframeRef.current?.contentWindow ?? null,
                token,
            );
            if (nextHeight !== null) {
                setMeasuredHeights((prev) =>
                    prev[revision.id] === nextHeight
                        ? prev
                        : { ...prev, [revision.id]: nextHeight },
                );
            }
        };
        window.addEventListener("message", handleMessage);
        return () => window.removeEventListener("message", handleMessage);
    }, [revision.id, token]);
    const srcDoc = useMemo(
        () =>
            buildCustomHtmlSrcDoc({
                html: customPage.html,
                token,
                appearance,
            }),
        [customPage.html, token, appearance],
    );

    return (
        <WorkspaceCustomHtmlContent
            customPage={customPage}
            height={height}
            iframeRef={iframeRef}
            onEvidence={onEvidence}
            revision={revision}
            showHeadline={showHeadline}
            srcDoc={srcDoc}
        />
    );
}
