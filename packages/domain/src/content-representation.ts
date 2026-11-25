export const CONTENT_INPUT_MAX_BYTES = 1024 * 1024;
export const CONTENT_NODE_MAX_COUNT = 50_000;
export const CONTENT_BLOCK_MAX_COUNT = 5_000;
export const CONTENT_MAX_DEPTH = 64;
export const CONTENT_BLOCK_TEXT_MAX_LENGTH = 65_536;
export const CONTENT_LIST_MAX_DEPTH = 3;
export const CONTENT_TABLE_MAX_ROWS = 200;
export const CONTENT_TABLE_MAX_COLUMNS = 50;
export const CONTENT_URL_MAX_LENGTH = 4_096;

import type {
    ContentBlock,
    ContentBlockData,
    ContentInline,
    ContentSource,
    StructuredSourceBlock,
} from "@cosmos/plugin-sdk";
export type {
    ContentBlock,
    ContentBlockData,
    ContentInline,
    ContentSource,
    StructuredSourceBlock,
};

export interface EvidenceRef {
    entryId: string;
    entryRevisionId: string;
    representationVersion: number;
    blockId?: string;
}
export const evidenceStatuses = [
    "available", "representation-unavailable", "source-revision-superseded",
    "media-unavailable", "access-restricted", "deleted",
] as const;
export type EvidenceStatus = (typeof evidenceStatuses)[number];
export interface ContentEvidence extends EvidenceRef { status: EvidenceStatus }
export interface ContentRepresentation {
    id: string;
    entryRevisionId: string;
    representationVersion: number;
    parserVersion: string;
    status: "complete" | "partial" | "failed";
    blocks: readonly ContentBlock[];
    contentText: string;
    qualitySignals?: Readonly<Record<string, number>>;
    createdAt: string;
    supersedesRepresentationId?: string | null;
}
export const contentProfiles = [
    "summary-only", "structured-content", "full-source-evidence", "media-metadata", "media-bytes",
] as const;
export type ContentProfile = (typeof contentProfiles)[number];

export function isControlledContentUrl(value: string): boolean {
    if (!value || value.length > CONTENT_URL_MAX_LENGTH) return false;
    try {
        const url = new URL(value);
        return url.protocol === "http:" || url.protocol === "https:";
    } catch {
        return false;
    }
}
