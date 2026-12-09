import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { z } from "zod";
import {
    evidenceRefSchema,
    workspaceCustomPageSchema,
    workspaceLimits,
    type WorkspaceCustomPage,
} from "@cosmos/api-views";

export type WorkspaceCustomHtmlFailureReason =
    | "invalid_json"
    | "invalid_schema"
    | "size_exceeded"
    | "disallowed_tag"
    | "external_url"
    | "disallowed_css";

export type WorkspaceCustomHtmlValidationResult =
    | {
          ok: true;
          data: {
              headline: string;
              customPage: WorkspaceCustomPage;
          };
      }
    | {
          ok: false;
          reasonCode: WorkspaceCustomHtmlFailureReason;
      };

type HtmlNode = DefaultTreeAdapterTypes.Node;
type HtmlElement = DefaultTreeAdapterTypes.Element;

const DISALLOWED_TAGS: Record<string, true> = {
    base: true,
    object: true,
    embed: true,
    applet: true,
    iframe: true,
    frame: true,
    frameset: true,
    portal: true,
};

const RESOURCE_URL_ATTRS: Record<string, true> = {
    src: true,
    poster: true,
    action: true,
    formaction: true,
    "xlink:href": true,
    background: true,
    cite: true,
    data: true,
    manifest: true,
};

const DATA_IMAGE_URL_RE = /^data:image\/[a-z0-9.+-]+(?:;[^,]*)?,/i;
const RAW_HTML_RE = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->|<![a-z]/i;

const plainTextSchema = (maxLength: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(maxLength)
        .refine((value) => !RAW_HTML_RE.test(value), "Raw HTML is not allowed.");

const rawCustomPageOutputSchema = z
    .object({
        headline: plainTextSchema(300),
        summary: plainTextSchema(workspaceLimits.maxCustomSummaryLength),
        html: z.string().refine((value) => value.trim().length > 0, "HTML must not be empty."),
        evidence: z.array(evidenceRefSchema).min(1).max(workspaceLimits.maxCustomEvidence),
    })
    .strict();

function isAllowedResourceUrl(raw: string): boolean {
    const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim();
    return cleaned.startsWith("#") || DATA_IMAGE_URL_RE.test(cleaned);
}

function parseSrcsetUrls(value: string): string[] {
    const urls: string[] = [];
    const len = value.length;
    let pos = 0;

    while (pos < len) {
        while (pos < len && (value[pos] === "," || /\s/.test(value[pos]!))) {
            pos += 1;
        }
        if (pos >= len) {
            break;
        }

        const start = pos;
        if (/^data:/i.test(value.slice(pos))) {
            while (pos < len && value[pos] !== "," && !/\s/.test(value[pos]!)) {
                pos += 1;
            }
            if (pos < len && value[pos] === ",") {
                pos += 1;
                while (pos < len && value[pos] !== "," && !/\s/.test(value[pos]!)) {
                    pos += 1;
                }
            }
        } else {
            while (pos < len && !/\s/.test(value[pos]!)) {
                pos += 1;
            }
            while (pos > start && value[pos - 1] === ",") {
                pos -= 1;
            }
        }

        const candidate = value.slice(start, pos);
        if (candidate.length > 0) {
            urls.push(candidate);
        }

        while (pos < len && value[pos] !== ",") {
            if (value[pos] === "(") {
                pos += 1;
                while (pos < len && value[pos] !== ")") {
                    pos += 1;
                }
            }
            pos += 1;
        }
        if (pos < len && value[pos] === ",") {
            pos += 1;
        }
    }

    return urls;
}

function normalizeCssForInspection(css: string): string {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    return withoutComments.replace(
        /\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f0-9a-fA-F])/g,
        (_match, hex: string | undefined, escaped: string | undefined) => {
            if (hex) {
                const codePoint = Number.parseInt(hex, 16);
                if (codePoint > 0 && codePoint <= 0x10ffff) {
                    return String.fromCodePoint(codePoint);
                }
                return "";
            }
            return escaped ?? "";
        },
    );
}

function validateCssText(rawCss: string): WorkspaceCustomHtmlFailureReason | null {
    const css = normalizeCssForInspection(rawCss);
    if (/@import(?![a-z0-9_-])/i.test(css)) {
        return "disallowed_css";
    }

    const urlCallRe = /\burl\s*\(/gi;
    let match: RegExpExecArray | null;
    while ((match = urlCallRe.exec(css)) !== null) {
        let index = match.index + match[0].length;
        while (index < css.length && /\s/.test(css[index]!)) {
            index += 1;
        }
        if (index >= css.length) {
            return "disallowed_css";
        }

        let target: string;
        const quote = css[index];
        if (quote === '"' || quote === "'") {
            index += 1;
            const start = index;
            while (index < css.length && css[index] !== quote) {
                index += 1;
            }
            if (index >= css.length) {
                return "disallowed_css";
            }
            target = css.slice(start, index);
            index += 1;
            while (index < css.length && /\s/.test(css[index]!)) {
                index += 1;
            }
            if (css[index] !== ")") {
                return "disallowed_css";
            }
        } else {
            const closeIdx = css.indexOf(")", index);
            if (closeIdx === -1) {
                return "disallowed_css";
            }
            target = css.slice(index, closeIdx).trim();
            index = closeIdx;
        }

        if (!isAllowedResourceUrl(target)) {
            return "disallowed_css";
        }
        urlCallRe.lastIndex = index + 1;
    }

    return null;
}

function isElement(node: HtmlNode): node is HtmlElement {
    return "tagName" in node && typeof node.tagName === "string";
}

function collectStyleText(element: HtmlElement): string {
    let text = "";
    for (const child of element.childNodes) {
        if (child.nodeName === "#text" && "value" in child) {
            text += child.value;
        }
    }
    return text;
}

function validateElement(element: HtmlElement): WorkspaceCustomHtmlFailureReason | null {
    const tag = element.tagName.toLowerCase();
    if (DISALLOWED_TAGS[tag]) {
        return "disallowed_tag";
    }

    for (const attr of element.attrs) {
        const attrName = (attr.prefix ? `${attr.prefix}:${attr.name}` : attr.name).toLowerCase();

        if (tag === "meta" && attrName === "http-equiv") {
            return "disallowed_tag";
        }

        if (attrName === "style") {
            const cssIssue = validateCssText(attr.value);
            if (cssIssue) {
                return cssIssue;
            }
            continue;
        }

        if (attrName === "ping") {
            const tokens = attr.value.trim().split(/\s+/).filter(Boolean);
            if (tokens.some((token) => !isAllowedResourceUrl(token))) {
                return "external_url";
            }
            continue;
        }

        if (attrName === "srcset" || attrName === "imagesrcset") {
            const urls = parseSrcsetUrls(attr.value);
            if (urls.length === 0 || urls.some((url) => !isAllowedResourceUrl(url))) {
                return "external_url";
            }
            continue;
        }

        if (attrName === "href") {
            if (tag === "a") {
                const cleaned = attr.value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
                if (!cleaned.startsWith("#")) {
                    return "external_url";
                }
            } else if (!isAllowedResourceUrl(attr.value)) {
                return "external_url";
            }
            continue;
        }

        if (RESOURCE_URL_ATTRS[attrName] && !isAllowedResourceUrl(attr.value)) {
            return "external_url";
        }
    }

    if (tag === "style") {
        const cssIssue = validateCssText(collectStyleText(element));
        if (cssIssue) {
            return cssIssue;
        }
    }

    return null;
}

function validateAst(root: HtmlNode): WorkspaceCustomHtmlFailureReason | null {
    const stack: HtmlNode[] = [root];
    while (stack.length > 0) {
        const current = stack.pop()!;
        if (isElement(current)) {
            const issue = validateElement(current);
            if (issue) {
                return issue;
            }
            if ("content" in current && current.content) {
                stack.push(current.content as HtmlNode);
            }
        }
        if ("childNodes" in current && Array.isArray(current.childNodes)) {
            for (let i = current.childNodes.length - 1; i >= 0; i -= 1) {
                const child = current.childNodes[i];
                if (child) {
                    stack.push(child);
                }
            }
        }
    }
    return null;
}

export function validateWorkspaceCustomHtmlOutput(raw: unknown): WorkspaceCustomHtmlValidationResult {
    let payload: unknown = raw;
    if (typeof raw === "string") {
        try {
            payload = JSON.parse(raw);
        } catch {
            return { ok: false, reasonCode: "invalid_json" };
        }
    }

    const parsed = rawCustomPageOutputSchema.safeParse(payload);
    if (!parsed.success) {
        return { ok: false, reasonCode: "invalid_schema" };
    }

    const { headline, summary, html, evidence } = parsed.data;
    const byteSize = Buffer.byteLength(html, "utf8");
    if (byteSize === 0 || byteSize > workspaceLimits.maxCustomHtmlBytes) {
        return { ok: false, reasonCode: "size_exceeded" };
    }

    const document = parse(html);
    const astFailure = validateAst(document);
    if (astFailure) {
        return { ok: false, reasonCode: astFailure };
    }

    const htmlSha256 = createHash("sha256").update(html, "utf8").digest("hex");
    const customPageParsed = workspaceCustomPageSchema.safeParse({
        summary,
        html,
        htmlSha256,
        byteSize,
        evidence,
    });
    if (!customPageParsed.success) {
        return { ok: false, reasonCode: "invalid_schema" };
    }

    return {
        ok: true,
        data: {
            headline,
            customPage: customPageParsed.data,
        },
    };
}
