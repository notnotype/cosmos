import {
    contentKinds,
    discoveryChannels,
    normalizePublisher,
    publisherKinds,
    type ContentKind,
    type ContentMetrics,
    type ContentSource,
    type DiscoveryChannel,
    type NormalizedAssetInput,
    type NormalizedIngestItem,
    type Publisher,
    type PublisherKind,
    type PublisherMetrics,
    type TemporalValue,
} from "@cosmos/plugin-sdk";
import { hashValue, stableStringify } from "./internal.js";
import type { StoryKind } from "./story-subtypes.js";

export {
    contentKinds,
    discoveryChannels,
    normalizePublisher,
    publisherKinds,
    type ContentKind,
    type ContentMetrics,
    type DiscoveryChannel,
    type NormalizedAssetInput,
    type NormalizedIngestItem,
    type Publisher,
    type PublisherKind,
    type PublisherMetrics,
};

export interface MinimalStoryProjection {
    id: string;
    kind: StoryKind;
    subtype: string | null;
    title: string;
    summary: string | null;
    entryId: string;
    revisionId: string;
}

export function deriveExternalKey(input: {
    externalId?: string | null;
    webUrl?: string | null;
    title: string;
    contentText?: string;
    publishedAt?: TemporalValue | null;
    sourceLocator?: Record<string, unknown>;
}): string {
    if (input.externalId?.trim()) {
        return `external:${input.externalId.trim()}`;
    }

    if (input.webUrl?.trim()) {
        return `url:${input.webUrl.trim()}`;
    }

    return `fallback:${hashValue([
        input.title.trim(),
        input.contentText?.trim() ?? "",
        input.publishedAt?.exact ?? "",
        stableStringify(input.sourceLocator ?? {}),
    ].join("\u001f"))}`;
}

export function fingerprintEntryRevision(input: {
    title: string;
    summary: string | null;
    contentText: string;
    webUrl: string | null;
    kind: ContentKind;
    publisher: Publisher | null;
    contentSource?: ContentSource;
}): string {
    const { contentSource, ...legacyFields } = input;
    // Preserve legacy fingerprints; declared source order changes revisions independently of parsing or downloads.
    const serialized = JSON.stringify(legacyFields);
    const { contentText: _derivedText, ...sourceFields } = legacyFields;
    return hashValue(contentSource === undefined ? serialized : `${JSON.stringify(sourceFields)}\u001f${stableStringify(contentSource)}`);
}
