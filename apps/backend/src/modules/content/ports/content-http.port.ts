import type {
    EntryDetail,
    EntryPage,
    FeedPage,
    MediaCleanupReport,
    ReadStatusFilter,
    RevisionDetail,
    SearchPage,
    SearchQuery,
} from "@cosmos/api-views";
import type { EntryRelationType } from "../../../shared/primitives/index.js";

export interface ContentHttpPort {
    feed(input: { cursor?: string; limit: number; readStatus?: ReadStatusFilter }): Promise<FeedPage>;
    search(input: SearchQuery): Promise<SearchPage>;
    entries(input: { sourceId?: string; cursor?: string; limit: number }): Promise<EntryPage>;
    entry(entryId: string): Promise<EntryDetail | null>;
    revision(revisionId: string): Promise<RevisionDetail | null>;
    readAsset(assetId: string): Promise<{ content: Uint8Array; mimeType: string } | null>;
    linkEntryRelation(input: {
        fromEntryId: string;
        toEntryId: string;
        relationType: EntryRelationType;
        producer?: string | null;
        producerVersion?: string | null;
        confidence?: number | null;
        evidence?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntryDetail | null>;
    unlinkEntryRelation(input: {
        fromEntryId: string;
        toEntryId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntryDetail | null>;
    getMediaCleanupReport(runId: string): Promise<MediaCleanupReport | null>;
}
