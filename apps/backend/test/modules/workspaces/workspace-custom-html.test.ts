import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { workspaceLimits } from "@cosmos/api-views";
import { validateWorkspaceCustomHtmlOutput } from "../../../src/modules/workspaces/index.js";

const validEvidence = [
    {
        entryId: "entry-1",
        entryRevisionId: "entry-rev-1",
        representationVersion: 1,
        blockId: "b1",
    },
];

function makeInput(html: string, overrides: Record<string, unknown> = {}) {
    return {
        headline: "Interactive Custom Workspace",
        summary: "Self-contained interactive view over bound evidence.",
        html,
        evidence: validEvidence,
        ...overrides,
    };
}

describe("validateWorkspaceCustomHtmlOutput", () => {
    it("accepts self-contained interactive HTML with inline script, style, SVG, data:image/*, and #anchor links", () => {
        const html = [
            "<!DOCTYPE html>",
            '<html lang="en">',
            "<head>",
            '<meta charset="utf-8">',
            "<title>Interactive Brief</title>",
            "<style>",
            'body { font-family: sans-serif; background: url("data:image/png;base64,iVBORw0KGgo="); }',
            ".accent { fill: url(#grad-1); }",
            "</style>",
            "</head>",
            "<body>",
            '<nav><a href="#details">Jump to details</a></nav>',
            '<img src="data:image/png;base64,iVBORw0KGgo=" srcset="data:image/png;base64,iVBORw0KGgo= 1x, data:image/png;base64,AAAA 2x" alt="Chart">',
            '<svg viewBox="0 0 100 100"><defs><linearGradient id="grad-1"></linearGradient><g id="icon-1"><circle cx="10" cy="10" r="5"/></g></defs><use href="#icon-1"/><use xlink:href="#icon-1"/></svg>',
            '<template id="row-tpl"><div><a href="#top">Top</a></div></template>',
            '<section id="details"><button id="btn">Filter</button></section>',
            '<script>document.getElementById("btn").addEventListener("click", () => {});</script>',
            "</body>",
            "</html>",
        ].join("\n");

        const result = validateWorkspaceCustomHtmlOutput(JSON.stringify(makeInput(html)));
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.data.headline).toBe("Interactive Custom Workspace");
            expect(result.data.customPage.summary).toBe("Self-contained interactive view over bound evidence.");
            expect(result.data.customPage.html).toBe(html);
            expect(result.data.customPage.byteSize).toBe(Buffer.byteLength(html, "utf8"));
            expect(result.data.customPage.htmlSha256).toBe(
                createHash("sha256").update(html, "utf8").digest("hex"),
            );
            expect(result.data.customPage.evidence).toEqual(validEvidence);
        }
    });

    it("rejects invalid JSON, invalid schemas, raw HTML in headline/summary, missing evidence, and >256 KiB HTML", () => {
        expect(validateWorkspaceCustomHtmlOutput("{bad json")).toEqual({
            ok: false,
            reasonCode: "invalid_json",
        });

        expect(validateWorkspaceCustomHtmlOutput(makeInput("<div>ok</div>", { evidence: [] }))).toEqual({
            ok: false,
            reasonCode: "invalid_schema",
        });

        expect(
            validateWorkspaceCustomHtmlOutput(makeInput("<div>ok</div>", { headline: "<b>Unsafe</b>" })),
        ).toEqual({
            ok: false,
            reasonCode: "invalid_schema",
        });

        expect(
            validateWorkspaceCustomHtmlOutput(makeInput("<div>ok</div>", { summary: "<script>x</script>" })),
        ).toEqual({
            ok: false,
            reasonCode: "invalid_schema",
        });

        expect(validateWorkspaceCustomHtmlOutput(makeInput("   "))).toEqual({
            ok: false,
            reasonCode: "invalid_schema",
        });

        const oversized = `<div>${"x".repeat(workspaceLimits.maxCustomHtmlBytes)}</div>`;
        expect(validateWorkspaceCustomHtmlOutput(makeInput(oversized))).toEqual({
            ok: false,
            reasonCode: "size_exceeded",
        });
    });

    it.each([
        '<base href="https://evil.example/">',
        '<meta http-equiv="Content-Security-Policy" content="default-src *">',
        '<meta HTTP-EQUIV="refresh" content="0;url=https://evil.example/">',
        '<iframe srcdoc="<p>hi</p>"></iframe>',
        '<object data="data:text/html,hi"></object>',
        '<embed src="data:text/html,hi">',
        '<applet code="Evil.class"></applet>',
        '<frameset><frame src="#a"></frameset>',
        '<portal src="#a"></portal>',
        '<template><iframe srcdoc="nested"></iframe></template>',
    ])("rejects disallowed tag %s", (snippet) => {
        expect(validateWorkspaceCustomHtmlOutput(makeInput(`<div>${snippet}</div>`))).toEqual({
            ok: false,
            reasonCode: "disallowed_tag",
        });
    });

    it.each([
        '<script src="https://cdn.example.com/lib.js"></script>',
        '<img src="https://evil.example.com/pixel.png">',
        '<img src="//evil.example.com/pixel.png">',
        '<img srcset="data:image/png;base64,AAA,https://evil.example.com/x.png">',
        '<link rel="stylesheet" href="https://cdn.example.com/app.css">',
        '<form action="https://evil.example.com/collect"></form>',
        '<button formaction="https://evil.example.com/collect">Go</button>',
        '<a href="javascript:alert(1)">Click</a>',
        '<a href="java&#x09;script:alert(1)">Click</a>',
        '<a href="vbscript:msgbox(1)">Click</a>',
        '<a href="https://evil.example.com/">External</a>',
        '<a href="#ok" ping="https://evil.example.com/ping">Beacon</a>',
        '<svg><use xlink:href="https://evil.example.com/sprite.svg#a"/></svg>',
        '<template><img src="https://evil.example.com/hidden.png"></template>',
    ])("rejects external or executable URL %s", (snippet) => {
        expect(validateWorkspaceCustomHtmlOutput(makeInput(`<div>${snippet}</div>`))).toEqual({
            ok: false,
            reasonCode: "external_url",
        });
    });

    it.each([
        '<style>@import url("https://fonts.example.com/css");</style>',
        '<style>@import "other.css";</style>',
        '<style>@\\69mport "other.css";</style>',
        '<style>body { background-image: url(https://evil.example.com/bg.png); }</style>',
        '<div style="background:url(https://evil.example.com/bg.png)">x</div>',
        '<div style="background:url(//evil.example.com/bg.png)">x</div>',
        '<template><div style="background:url(https://evil.example.com/bg.png)">x</div></template>',
    ])("rejects disallowed CSS %s", (snippet) => {
        expect(validateWorkspaceCustomHtmlOutput(makeInput(`<div>${snippet}</div>`))).toEqual({
            ok: false,
            reasonCode: "disallowed_css",
        });
    });
});
