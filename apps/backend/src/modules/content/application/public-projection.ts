import type { EntryDetail, PublicAssetSnapshot, RevisionDetail } from "@cosmos/api-views";

/**
 * Product API 公开投影：Asset 只发公开字段，剥离仓储内部 `storageKey`。
 */
export function toPublicAsset(asset: PublicAssetSnapshot) {
    return {
        id: asset.id,
        kind: asset.kind,
        status: asset.status,
        sourceUrl: asset.sourceUrl,
        mimeType: asset.mimeType,
        byteSize: asset.byteSize,
        errorMessage: asset.errorMessage ?? null,
        errorCode: asset.errorCode ?? null,
        attemptCount: asset.attemptCount ?? 0,
    };
}

function toPublicAssets<T extends { assets: readonly PublicAssetSnapshot[] }>(value: T) {
    return {
        ...value,
        assets: value.assets.map(toPublicAsset),
    };
}

export function toPublicPage<T extends { items: readonly { assets: readonly PublicAssetSnapshot[] }[] }>(page: T) {
    return {
        ...page,
        items: page.items.map(toPublicAssets),
    };
}

export function toPublicEntryDetail(entry: EntryDetail) {
    return {
        ...entry,
        revisions: entry.revisions.map(toPublicAssets),
    };
}

export function toPublicRevisionDetail(revision: RevisionDetail) {
    return toPublicAssets(revision);
}
