import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
    HttpCosmosClient,
    workspaceRevisionDetailSchema,
    type WorkspaceKind,
    type WorkspaceRevisionDetail,
    type WorkspaceRevisionSummary,
} from "@cosmos/api-views";

import {
    WorkspaceReportContent,
    WorkspaceReportView,
} from "@/features/workspaces/view/sections/workspace-report-view";
import {
    CUSTOM_HTML_HEIGHT_DEFAULT,
    CUSTOM_HTML_SANDBOX_CSP,
    buildCustomHtmlSrcDoc,
} from "@/features/workspaces/model/custom-html-sandbox";
import { WorkspaceCustomHtmlContent } from "@/features/workspaces/view/sections/workspace-custom-html-view";
import { messages } from "@/shared/copy/messages";
import { Dialog } from "@/shared/ui/dialog";
const CREATED_AT = "2026-12-02T00:00:00.000Z";

function makeRevision(revision = 2): WorkspaceRevisionDetail {
    return workspaceRevisionDetailSchema.parse({
        id: `ws-rev-${revision}`,
        revision,
        headline: `Synthesis report v${revision}`,
        producer: "agent",
        producerVersion: "cosmos.workspace-synthesis@1",
        provider: "openai",
        model: "gpt-4.1",
        usage: {
            inputTokens: 1200,
            outputTokens: 450,
            totalTokens: 1650,
        },
        cost: {
            input: 0.0012,
            output: 0.0018,
            total: 0.003,
            currency: "USD",
        },
        workflowRunId: `run-${revision}`,
        createdAt: CREATED_AT,
        sections: [
            {
                id: "s1",
                heading: "Key Developments",
                kind: "fact",
                blocks: [
                    {
                        id: "s1-b1",
                        type: "paragraph",
                        data: { inlines: [{ type: "text", text: "Verified event summary." }] },
                    },
                ],
                evidence: [
                    {
                        entryId: "entry-1",
                        entryRevisionId: "entry-rev-1",
                        representationVersion: 1,
                        blockId: "blk-1",
                    },
                ],
            },
            {
                id: "s2",
                heading: "Synthesis Outlook",
                kind: "opinion",
                blocks: [
                    {
                        id: "s2-b1",
                        type: "paragraph",
                        data: { inlines: [{ type: "text", text: "Agent synthesis analysis." }] },
                    },
                ],
                evidence: [],
            },
        ],
        input: {
            bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
            stories: [{ storyId: "story-1", storyRevisionId: "sr-1", title: "Story One" }],
            sources: [
                {
                    storyId: "story-1",
                    storyRevisionId: "sr-1",
                    entryId: "entry-1",
                    entryRevisionId: "entry-rev-1",
                    representationVersion: 1,
                    blockIds: ["blk-1"],
                    includedCharacterCount: 200,
                    truncated: false,
                    omitted: false,
                    reason: null,
                },
            ],
            omittedStoryCount: 0,
            omittedSourceCount: 0,
        },
    });
}

function makeCustomHtmlRevision(revision = 3): WorkspaceRevisionDetail {
    const html = "<style>.card{padding:8px}</style><div class=\"card\">Interactive Brief</div>";
    return workspaceRevisionDetailSchema.parse({
        id: `ws-rev-${revision}`,
        revision,
        renderMode: "custom_html",
        headline: `Custom page v${revision}`,
        producer: "agent",
        producerVersion: "cosmos.workspace-synthesis@1",
        provider: "openai",
        model: "gpt-4.1",
        workflowRunId: `run-${revision}`,
        createdAt: CREATED_AT,
        sections: [],
        customPage: {
            summary: "基于最新来源生成的交互式概览页面。",
            html,
            htmlSha256: "a".repeat(64),
            byteSize: new TextEncoder().encode(html).byteLength,
            evidence: [
                {
                    entryId: "entry-1",
                    entryRevisionId: "entry-rev-1",
                    representationVersion: 1,
                    blockId: "blk-1",
                },
            ],
        },
        input: {
            bindings: [{ targetType: "topic", targetId: "topic-1", isPrimaryAnchor: true }],
            stories: [{ storyId: "story-1", storyRevisionId: "sr-1", title: "Story One" }],
            sources: [],
            omittedStoryCount: 0,
            omittedSourceCount: 0,
        },
    });
}

function makeRevisionsList(): WorkspaceRevisionSummary[] {
    const rev2 = makeRevision(2);
    const rev1 = makeRevision(1);
    return [
        {
            id: rev2.id,
            revision: rev2.revision,
            renderMode: rev2.renderMode,
            headline: rev2.headline,
            producer: rev2.producer,
            producerVersion: rev2.producerVersion,
            provider: rev2.provider,
            model: rev2.model,
            usage: rev2.usage,
            cost: rev2.cost,
            workflowRunId: rev2.workflowRunId,
            createdAt: rev2.createdAt,
        },
        {
            id: rev1.id,
            revision: rev1.revision,
            renderMode: rev1.renderMode,
            headline: rev1.headline,
            producer: rev1.producer,
            producerVersion: rev1.producerVersion,
            provider: rev1.provider,
            model: rev1.model,
            usage: rev1.usage,
            cost: rev1.cost,
            workflowRunId: rev1.workflowRunId,
            createdAt: rev1.createdAt,
        },
    ];
}

function findElements(
    node: ReactNode,
    predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
    out: ReactElement<Record<string, unknown>>[] = [],
): ReactElement<Record<string, unknown>>[] {
    if (Array.isArray(node)) {
        for (const item of node) findElements(item, predicate, out);
        return out;
    }
    if (!isValidElement(node)) return out;
    const element = node as ReactElement<Record<string, unknown>>;
    if (predicate(element)) {
        out.push(element);
    }
    if (element.props.children !== undefined) {
        findElements(element.props.children as ReactNode, predicate, out);
    }
    return out;
}

describe("WorkspaceReportView", () => {
    const api = new HttpCosmosClient({ baseUrl: "" });

    it.each<WorkspaceKind>(["dossier", "brief", "timeline", "learning"])(
        "renders template layout for %s workspaces and distinguishes opinion sections",
        (kind) => {
            const revision = makeRevision(2);
            const html = renderToStaticMarkup(
                createElement(WorkspaceReportView, {
                    kind,
                    revision,
                    revisions: makeRevisionsList(),
                    selectedRevisionNumber: 2,
                    isHistoryRevision: false,
                    loadingRevision: false,
                    revisionError: null,
                    checklist: [
                        { id: "c1", text: "Review", done: true, updatedAt: CREATED_AT },
                        { id: "c2", text: "Practice", done: false, updatedAt: CREATED_AT },
                    ],
                    evidenceApi: api,
                    onSelectRevision: vi.fn(),
                }),
            );

            expect(html).toContain(`data-workspace-template="${kind}"`);
            expect(html).toContain(messages.workspaces.kinds[kind]);
            expect(html).toContain(messages.workspaces.report.agentOpinion);
            expect(html).toContain(messages.workspaces.report.factBadge);
            expect(html).toContain(messages.workspaces.report.evidenceLabel(1));
            expect(html).toContain("Synthesis report v2");
            if (kind === "learning") {
                expect(html).toContain("1/2");
            }
        },
    );

    it("renders history badge when viewing an older revision", () => {
        const html = renderToStaticMarkup(
            createElement(WorkspaceReportView, {
                kind: "dossier",
                revision: makeRevision(1),
                revisions: makeRevisionsList(),
                selectedRevisionNumber: 1,
                isHistoryRevision: true,
                loadingRevision: false,
                revisionError: null,
                evidenceApi: api,
                onSelectRevision: vi.fn(),
            }),
        );

        expect(html).toContain(messages.workspaces.report.historyVersion);
        expect(html).toContain(messages.workspaces.report.versionOption(1));
        expect(html).toContain(messages.workspaces.report.versionOption(2));
    });

    it("invokes onSelectRevision on version change and onSelectEvidence on evidence click", () => {
        const onSelectRevision = vi.fn();
        const onEvidence = vi.fn();
        const revision = makeRevision(2);

        const tree = WorkspaceReportContent({
            kind: "dossier",
            revision,
            revisions: makeRevisionsList(),
            selectedRevisionNumber: 2,
            isHistoryRevision: false,
            loadingRevision: false,
            revisionError: null,
            onSelectRevision,
            onEvidence,
        });

        const selects = findElements(tree, (el) => el.type === "select");
        expect(selects).toHaveLength(1);
        const onChange = selects[0]?.props.onChange as ((e: { target: { value: string } }) => void) | undefined;
        onChange?.({ target: { value: "1" } });
        expect(onSelectRevision).toHaveBeenCalledWith(1);

        const layoutElements = findElements(
            tree,
            (el) => typeof el.type === "function" && el.props.revision === revision,
        );
        const sectionTree = (layoutElements[0]?.type as ((p: Record<string, unknown>) => ReactNode))(
            layoutElements[0]!.props,
        );
        const triggers = findElements(
            sectionTree,
            (el) => typeof el.props.onClick === "function"
                && String(el.props.children) === messages.workspaces.report.evidenceLabel(1),
        );
        expect(triggers).toHaveLength(1);
        (triggers[0]?.props.onClick as () => void)();
        expect(onEvidence).toHaveBeenCalledWith(revision.sections[0]?.evidence[0]);

        // Confirm rendering with Dialog wrapper works cleanly
        const markup = renderToStaticMarkup(
            createElement(
                Dialog,
                {},
                createElement(WorkspaceReportContent, {
                    kind: "dossier",
                    revision,
                    revisions: makeRevisionsList(),
                    selectedRevisionNumber: 2,
                    isHistoryRevision: false,
                    loadingRevision: false,
                    revisionError: null,
                    onSelectRevision,
                    onEvidence,
                }),
            ),
        );
        expect(markup).toContain(messages.workspaces.report.evidenceLabel(1));
    });

    it("renders custom_html revision in a tightly sandboxed iframe with provenance header and evidence trigger", () => {
        const customRevision = makeCustomHtmlRevision(3);
        const customSummary: WorkspaceRevisionSummary = {
            id: customRevision.id,
            revision: customRevision.revision,
            renderMode: "custom_html",
            headline: customRevision.headline,
            producer: customRevision.producer,
            producerVersion: customRevision.producerVersion,
            provider: customRevision.provider,
            model: customRevision.model,
            workflowRunId: customRevision.workflowRunId,
            createdAt: customRevision.createdAt,
        };

        const html = renderToStaticMarkup(
            createElement(WorkspaceReportView, {
                kind: "custom",
                revision: customRevision,
                revisions: [customSummary],
                selectedRevisionNumber: 3,
                isHistoryRevision: false,
                loadingRevision: false,
                revisionError: null,
                evidenceApi: api,
                onSelectRevision: vi.fn(),
            }),
        );

        expect(html).toContain(messages.workspaces.kinds.custom);
        expect(html).toContain(messages.workspaces.customPage.isolatedBadge);
        expect(html).toContain("基于最新来源生成的交互式概览页面。");
        expect(html).toContain(messages.workspaces.report.evidenceLabel(1));
        expect(html).toContain('data-testid="workspace-custom-html-iframe"');
        expect(html).toContain('sandbox="allow-scripts"');
        expect(html).toContain('referrerPolicy="no-referrer"');
        expect(html).not.toContain("allow-same-origin");
        expect(html).not.toContain("allow-top-navigation");
        expect(html).not.toContain("allow-popups");
        expect(html).not.toContain("data-workspace-template");

        const onEvidence = vi.fn();
        const srcDoc = buildCustomHtmlSrcDoc({
            html: customRevision.customPage!.html,
            token: "test_token_1234",
        });
        const tree = WorkspaceCustomHtmlContent({
            revision: customRevision,
            customPage: customRevision.customPage!,
            srcDoc,
            height: CUSTOM_HTML_HEIGHT_DEFAULT,
            onEvidence,
        });

        const iframes = findElements(tree, (el) => el.type === "iframe");
        expect(iframes).toHaveLength(1);
        expect(iframes[0]?.props.sandbox).toBe("allow-scripts");
        expect(iframes[0]?.props.referrerPolicy).toBe("no-referrer");
        expect(String(iframes[0]?.props.srcDoc)).toContain(CUSTOM_HTML_SANDBOX_CSP);
        expect(String(iframes[0]?.props.srcDoc)).toContain("Interactive Brief");
        const triggers = findElements(
            tree,
            (el) => typeof el.props.onClick === "function"
                && String(el.props.children) === messages.workspaces.report.evidenceLabel(1),
        );
        expect(triggers).toHaveLength(1);
        (triggers[0]?.props.onClick as () => void)();
        expect(onEvidence).toHaveBeenCalledWith(customRevision.customPage?.evidence[0]);
    });
});
