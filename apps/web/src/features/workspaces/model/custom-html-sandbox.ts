export const CUSTOM_HTML_SANDBOX_CSP =
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

export const CUSTOM_HTML_HEIGHT_MIN = 240;
export const CUSTOM_HTML_HEIGHT_MAX = 4000;
export const CUSTOM_HTML_HEIGHT_DEFAULT = 480;
export const CUSTOM_HTML_HEIGHT_MESSAGE_TYPE = "cosmos:custom-height";

export type CustomHtmlAppearance = "light" | "dark";

const SANDBOX_TOKEN_PATTERN = /^[a-zA-Z0-9_-]{8,64}$/;
const DOCTYPE_TAG_REGEX = /<!doctype\b[^>]*>/gi;
const HEAD_SECTION_REGEX = /<head\b[^>]*>([\s\S]*?)<\/head>/gi;
const BODY_SECTION_REGEX = /<body\b[^>]*>([\s\S]*)<\/body>/i;
const STYLE_OR_SCRIPT_TAG_REGEX = /<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi;
const OUTER_SHELL_TAG_REGEX = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>|<\/?(?:html|head|body)\b[^>]*>|<(?:meta|base)\b[^>]*>/gi;

export function isValidCustomHtmlSandboxToken(token: string): boolean {
    return SANDBOX_TOKEN_PATTERN.test(token);
}

function buildThemeStyleCss(appearance: CustomHtmlAppearance): string {
    const isDark = appearance === "dark";
    const bg = isDark ? "#141715" : "#f4f3ee";
    const fg = isDark ? "#e4e9e3" : "#1c1f1c";
    const muted = isDark ? "#939b92" : "#666a62";
    const surface = isDark ? "#1c201d" : "#fffefb";
    const border = isDark ? "#292e2a" : "#e6e4dc";
    const accent = isDark ? "#64ab8f" : "#2c5f4f";
    const colorScheme = isDark ? "dark" : "light";

    return [
        `:root {`,
        `  color-scheme: ${colorScheme};`,
        `  --bg: ${bg};`,
        `  --fg: ${fg};`,
        `  --muted: ${muted};`,
        `  --surface: ${surface};`,
        `  --border: ${border};`,
        `  --accent: ${accent};`,
        `}`,
        `*, *::before, *::after { box-sizing: border-box; }`,
        `html { height: auto; }`,
        `html, body {`,
        `  margin: 0;`,
        `  padding: 0;`,
        `  background: var(--bg);`,
        `  color: var(--fg);`,
        `  font-family: system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;`,
        `  line-height: 1.6;`,
        `}`,
        `body { padding: 16px; min-height: 0; height: auto; }`,
    ].join("\n");
}

function buildHeightReportScript(token: string): string {
    const serializedType = JSON.stringify(CUSTOM_HTML_HEIGHT_MESSAGE_TYPE).replace(/</g, "\\u003c");
    const serializedToken = JSON.stringify(token).replace(/</g, "\\u003c");
    return `(function(){var T=${serializedType},K=${serializedToken},MIN=${CUSTOM_HTML_HEIGHT_MIN},MAX=${CUSTOM_HTML_HEIGHT_MAX},prev=0;function report(){var b=document.body,d=document.documentElement;var raw=b?Math.max(b.scrollHeight,b.offsetHeight,Math.ceil(b.getBoundingClientRect().height)):(d?d.scrollHeight:0);if(!Number.isFinite(raw)||raw<=0)return;var h=Math.min(MAX,Math.max(MIN,Math.ceil(raw)));if(h===prev)return;prev=h;try{if(window.parent&&window.parent!==window){window.parent.postMessage({type:T,token:K,height:h},"*");}}catch(_e){}}if(document.readyState==="loading"){document.addEventListener("DOMContentLoaded",report,{once:true});}else{report();}window.addEventListener("load",report);if(typeof ResizeObserver==="function"){var ro=new ResizeObserver(report);if(document.body)ro.observe(document.body);}})();`;
}

function extractHeadAndBody(rawHtml: string): { headNodes: string; bodyNodes: string } {
    const headChunks: string[] = [];
    let working = rawHtml.replace(DOCTYPE_TAG_REGEX, "");

    working = working.replace(HEAD_SECTION_REGEX, (_match, headInner: string) => {
        const preserved = headInner.match(STYLE_OR_SCRIPT_TAG_REGEX);
        if (preserved) {
            headChunks.push(...preserved);
        }
        return "";
    });

    const bodyMatch = working.match(BODY_SECTION_REGEX);
    if (bodyMatch) {
        working = bodyMatch[1] ?? "";
    }

    const bodyNodes = working
        .replace(OUTER_SHELL_TAG_REGEX, (fullMatch, preservedTag?: string) => (
            preservedTag ? fullMatch : ""
        ))
        .trim();

    return {
        headNodes: headChunks.join("\n"),
        bodyNodes,
    };
}

export function buildCustomHtmlSrcDoc({
    html,
    token,
    appearance = "light",
}: {
    html: string;
    token: string;
    appearance?: CustomHtmlAppearance;
}): string {
    if (!isValidCustomHtmlSandboxToken(token)) {
        throw new Error("Invalid custom HTML sandbox token.");
    }

    const resolvedAppearance: CustomHtmlAppearance = appearance === "dark" ? "dark" : "light";
    const { headNodes, bodyNodes } = extractHeadAndBody(html);
    const themeCss = buildThemeStyleCss(resolvedAppearance);
    const heightScript = buildHeightReportScript(token);

    return [
        "<!doctype html>",
        `<html lang="zh-CN" data-cosmos-appearance="${resolvedAppearance}">`,
        "<head>",
        `<meta http-equiv="Content-Security-Policy" content="${CUSTOM_HTML_SANDBOX_CSP}">`,
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<style>${themeCss}</style>`,
        headNodes,
        "</head>",
        "<body>",
        bodyNodes,
        `<script>${heightScript}</script>`,
        "</body>",
        "</html>",
    ]
        .filter((part) => part.length > 0)
        .join("\n");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return false;
    }
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

export function parseCustomHtmlHeightMessage(
    event: { origin: string; data: unknown; source: unknown },
    expectedSource: unknown,
    expectedToken: string,
): number | null {
    if (event.origin !== "null") {
        return null;
    }
    if (!expectedSource || event.source !== expectedSource) {
        return null;
    }
    if (!isValidCustomHtmlSandboxToken(expectedToken)) {
        return null;
    }
    if (!isPlainObject(event.data)) {
        return null;
    }
    if (event.data.type !== CUSTOM_HTML_HEIGHT_MESSAGE_TYPE) {
        return null;
    }
    if (event.data.token !== expectedToken) {
        return null;
    }
    const rawHeight = event.data.height;
    if (typeof rawHeight !== "number" || !Number.isFinite(rawHeight) || rawHeight <= 0) {
        return null;
    }
    return Math.min(
        CUSTOM_HTML_HEIGHT_MAX,
        Math.max(CUSTOM_HTML_HEIGHT_MIN, Math.round(rawHeight)),
    );
}
