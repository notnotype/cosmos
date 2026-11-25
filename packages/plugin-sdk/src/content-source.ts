/** 连接器产出的结构化内容源与块类型（SPI 与 domain 共用）。 */

export type ContentInline =
    | { type: "text"; text: string }
    | { type: "link"; text: string; url: string }
    | { type: "strong" | "emphasis"; inlines: readonly ContentInline[] }
    | { type: "code"; text: string };

export interface ContentBlockData {
    heading: { level: number; inlines: readonly ContentInline[] };
    paragraph: { inlines: readonly ContentInline[] };
    quote: { blocks: readonly ContentBlock[] };
    list: { ordered: boolean; items: readonly { inlines: readonly ContentInline[]; blocks?: readonly ContentBlock[] }[] };
    code: { text: string; language?: string };
    image: { assetId: string; sourceUrl?: string; alt?: string; caption?: string };
    video: { assetId: string; sourceUrl?: string; posterAssetId?: string; title?: string; duration?: number };
    audio: { assetId: string; sourceUrl?: string; posterAssetId?: string; title?: string; duration?: number };
    embed: { provider: string; url: string; title?: string };
    table: { columns: readonly string[]; rows: readonly (readonly string[])[] };
    divider: Record<string, never>;
    unknown: { text?: string; sourceUrl?: string; reason: string };
}

export type ContentBlock = {
    [K in keyof ContentBlockData]: {
        id: string; type: K; data: ContentBlockData[K]; source?: string; warnings?: readonly string[];
    }
}[keyof ContentBlockData];

type SourceData<K extends keyof ContentBlockData> = K extends "image" | "video" | "audio"
    ? Omit<ContentBlockData[K], "assetId" | "posterAssetId"> & { sourceUrl: string }
    : K extends "quote" ? { blocks: readonly StructuredSourceBlock[] }
    : K extends "list" ? { ordered: boolean; items: readonly { inlines: readonly ContentInline[]; blocks?: readonly StructuredSourceBlock[] }[] }
    : ContentBlockData[K];

export type StructuredSourceBlock = {
    [K in keyof ContentBlockData]: { type: K; data: SourceData<K>; source?: string; warnings?: readonly string[] }
}[keyof ContentBlockData];

export type ContentSource =
    | { format: "plain-text"; text: string }
    | { format: "safe-html-input"; html: string; baseUrl?: string }
    | { format: "structured-source-content"; blocks: readonly StructuredSourceBlock[] };
