import { describe, expect, it } from "vitest";

import {
    buildCustomHtmlSrcDoc,
    CUSTOM_HTML_HEIGHT_DEFAULT,
    CUSTOM_HTML_HEIGHT_MAX,
    CUSTOM_HTML_HEIGHT_MESSAGE_TYPE,
    CUSTOM_HTML_HEIGHT_MIN,
    CUSTOM_HTML_SANDBOX_CSP,
    isValidCustomHtmlSandboxToken,
    parseCustomHtmlHeightMessage,
} from "@/features/workspaces/model/custom-html-sandbox";

const VALID_TOKEN = "token_12345678-abcd";

describe("custom-html-sandbox", () => {
    it("exposes expected CSP and height bounds", () => {
        expect(CUSTOM_HTML_SANDBOX_CSP).toBe(
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
        );
        expect(CUSTOM_HTML_HEIGHT_MIN).toBe(240);
        expect(CUSTOM_HTML_HEIGHT_MAX).toBe(4000);
        expect(CUSTOM_HTML_HEIGHT_DEFAULT).toBe(480);
        expect(CUSTOM_HTML_HEIGHT_MESSAGE_TYPE).toBe("cosmos:custom-height");
    });

    it("validates sandbox tokens strictly", () => {
        expect(isValidCustomHtmlSandboxToken(VALID_TOKEN)).toBe(true);
        expect(isValidCustomHtmlSandboxToken("a".repeat(8))).toBe(true);
        expect(isValidCustomHtmlSandboxToken("a".repeat(64))).toBe(true);
        expect(isValidCustomHtmlSandboxToken("short")).toBe(false);
        expect(isValidCustomHtmlSandboxToken("a".repeat(65))).toBe(false);
        expect(isValidCustomHtmlSandboxToken("bad</script>token")).toBe(false);
        expect(isValidCustomHtmlSandboxToken('bad"quote-token')).toBe(false);

        expect(() =>
            buildCustomHtmlSrcDoc({ html: "<p>hi</p>", token: "bad</script>" }),
        ).toThrow("Invalid custom HTML sandbox token.");
    });

    it("places CSP meta as the very first meta in head and strips outer wrappers", () => {
        const input = [
            "<!DOCTYPE html>",
            '<html lang="en">',
            "<head>",
            '<meta charset="latin1">',
            '<meta http-equiv="Content-Security-Policy" content="default-src *">',
            '<base href="https://evil.example/">',
            "<title>Untrusted Title</title>",
            "<style>.card { color: var(--accent); }</style>",
            "</head>",
            '<body class="external">',
            '<meta http-equiv="refresh" content="0;url=https://evil.example/">',
            "<main><h1>Custom Report</h1></main>",
            "</body>",
            "</html>",
        ].join("\n");

        const doc = buildCustomHtmlSrcDoc({
            html: input,
            token: VALID_TOKEN,
            appearance: "light",
        });

        const headMatch = doc.match(/<head>([\s\S]*?)<\/head>/i);
        expect(headMatch).not.toBeNull();
        const headInner = headMatch?.[1]?.trim() ?? "";

        expect(
            headInner.startsWith(
                `<meta http-equiv="Content-Security-Policy" content="${CUSTOM_HTML_SANDBOX_CSP}">`,
            ),
        ).toBe(true);
        expect(headInner).toContain('<meta charset="utf-8">');
        expect(headInner).not.toContain("default-src *");
        expect(headInner).not.toContain("latin1");
        expect(headInner).toContain(".card { color: var(--accent); }");

        expect(doc).toContain("<main><h1>Custom Report</h1></main>");
        expect(doc).not.toContain("https://evil.example/");
        expect(doc).not.toContain("Untrusted Title");

        // Only a single closing script tag (from our height reporter)
        const scriptCloseMatches = doc.match(/<\/script>/gi) ?? [];
        expect(scriptCloseMatches).toHaveLength(1);
        expect(doc).toContain(VALID_TOKEN);
        expect(doc).toContain(CUSTOM_HTML_HEIGHT_MESSAGE_TYPE);
    });

    it("injects NeuroBook light and dark theme variables", () => {
        const lightDoc = buildCustomHtmlSrcDoc({
            html: "<p>Theme</p>",
            token: VALID_TOKEN,
            appearance: "light",
        });
        expect(lightDoc).toContain("color-scheme: light;");
        expect(lightDoc).toContain("--bg: #f4f3ee;");
        expect(lightDoc).toContain("--fg: #1c1f1c;");
        expect(lightDoc).toContain("--muted: #666a62;");
        expect(lightDoc).toContain("--surface: #fffefb;");
        expect(lightDoc).toContain("--border: #e6e4dc;");
        expect(lightDoc).toContain("--accent: #2c5f4f;");

        const darkDoc = buildCustomHtmlSrcDoc({
            html: "<p>Theme</p>",
            token: VALID_TOKEN,
            appearance: "dark",
        });
        expect(darkDoc).toContain("color-scheme: dark;");
        expect(darkDoc).toContain("--bg: #141715;");
        expect(darkDoc).toContain("--fg: #e4e9e3;");
        expect(darkDoc).toContain("--muted: #939b92;");
        expect(darkDoc).toContain("--surface: #1c201d;");
        expect(darkDoc).toContain("--border: #292e2a;");
        expect(darkDoc).toContain("--accent: #64ab8f;");
    });

    it("parses and clamps valid height messages while rejecting invalid or untrusted ones", () => {
        const frameWindow = { id: "iframe-window" };
        const otherWindow = { id: "other-window" };

        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: {
                        type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE,
                        token: VALID_TOKEN,
                        height: 640.4,
                    },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBe(640);

        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: {
                        type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE,
                        token: VALID_TOKEN,
                        height: 50,
                    },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBe(CUSTOM_HTML_HEIGHT_MIN);

        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: {
                        type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE,
                        token: VALID_TOKEN,
                        height: 9999,
                    },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBe(CUSTOM_HTML_HEIGHT_MAX);

        // Reject wrong origin
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "https://example.com",
                    source: frameWindow,
                    data: { type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: VALID_TOKEN, height: 500 },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();

        // Reject wrong source or null expectedSource
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: otherWindow,
                    data: { type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: VALID_TOKEN, height: 500 },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: { type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: VALID_TOKEN, height: 500 },
                },
                null,
                VALID_TOKEN,
            ),
        ).toBeNull();

        // Reject wrong token
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: { type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: "wrong_token", height: 500 },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();

        // Reject wrong type or malformed data
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: { type: "other:event", token: VALID_TOKEN, height: 500 },
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: null,
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();
        expect(
            parseCustomHtmlHeightMessage(
                {
                    origin: "null",
                    source: frameWindow,
                    data: [{ type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: VALID_TOKEN, height: 500 }],
                },
                frameWindow,
                VALID_TOKEN,
            ),
        ).toBeNull();

        // Reject NaN / Infinity / non-positive / non-number height
        for (const badHeight of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -100, "500"]) {
            expect(
                parseCustomHtmlHeightMessage(
                    {
                        origin: "null",
                        source: frameWindow,
                        data: { type: CUSTOM_HTML_HEIGHT_MESSAGE_TYPE, token: VALID_TOKEN, height: badHeight },
                    },
                    frameWindow,
                    VALID_TOKEN,
                ),
            ).toBeNull();
        }
    });
});
