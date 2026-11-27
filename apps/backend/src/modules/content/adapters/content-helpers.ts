import type { EntryRelation, TemporalValue } from "@cosmos/api-views";
import type { Prisma } from "@prisma/client";
import { isSymmetricEntryRelationType } from "../../../shared/primitives/index.js";
import { parseJson } from "../../../shared/storage/index.js";

export function exactTemporalValue(date: Date | null): TemporalValue | null {
    return date
        ? {
            exact: date.toISOString(),
            exactPrecision: "second",
            fallback: null,
        }
        : null;
}

export function toAssetSnapshot(asset: {
    id: string;
    kind: string;
    status: string;
    sourceUrl: string | null;
    storageKey: string | null;
    mimeType: string | null;
    byteSize: number | null;
    errorMessage?: string | null;
    errorCode?: string | null;
    attemptCount?: number;
}) {
    return {
        id: asset.id,
        kind: asset.kind,
        status: asset.status as "saved" | "failed" | "skipped" | "metadata_only",
        sourceUrl: asset.sourceUrl,
        storageKey: asset.storageKey,
        mimeType: asset.mimeType,
        byteSize: asset.byteSize,
        errorMessage: asset.errorMessage ?? null,
        errorCode: asset.errorCode ?? null,
        attemptCount: asset.attemptCount ?? 0,
    };
}

export async function entryRelationIndexByEntry(
    client: Prisma.TransactionClient,
    entryIds: readonly string[],
): Promise<Map<string, EntryRelation[]>> {
    const index = new Map<string, EntryRelation[]>();
    if (entryIds.length === 0) {
        return index;
    }
    const wanted = new Set(entryIds);
    const rows = await client.entryRelation.findMany({
        where: {
            OR: [
                { fromEntryId: { in: [...entryIds] } },
                { toEntryId: { in: [...entryIds] } },
            ],
        },
        include: {
            fromEntry: {
                include: {
                    sourceInstance: { select: { id: true, name: true } },
                    currentRevision: { select: { title: true } },
                },
            },
            toEntry: {
                include: {
                    sourceInstance: { select: { id: true, name: true } },
                    currentRevision: { select: { title: true } },
                },
            },
        },
        orderBy: { createdAt: "asc" },
    });
    for (const row of rows) {
        const symmetric = isSymmetricEntryRelationType(row.relationType);
        const sides = [
            { readFrom: row.fromEntryId, other: row.toEntry, direction: "outgoing" as const },
            { readFrom: row.toEntryId, other: row.fromEntry, direction: "incoming" as const },
        ];
        for (const side of sides) {
            if (!wanted.has(side.readFrom)) {
                continue;
            }
            const relations = index.get(side.readFrom) ?? [];
            relations.push({
                entryId: side.other.id,
                relationType: row.relationType,
                direction: symmetric ? "symmetric" : side.direction,
                title: side.other.currentRevision?.title ?? null,
                sourceId: side.other.sourceInstance.id,
                sourceName: side.other.sourceInstance.name,
                producer: row.producer,
                producerVersion: row.producerVersion,
                confidence: row.confidence,
                evidence: row.evidence,
                actor: row.actorJson == null ? null : parseJson<string>(row.actorJson),
                reason: row.reason,
            });
            index.set(side.readFrom, relations);
        }
    }
    return index;
}
