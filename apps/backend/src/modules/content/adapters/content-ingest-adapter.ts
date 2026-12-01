import type { IngestTriggerKind } from "@cosmos/api-views";
import { temporalProjection, type NormalizedIngestItem } from "@cosmos/plugin-sdk";
import type { PrismaClient } from "@prisma/client";
import type { PersistIngestItemResult } from "../../../shared/primitives/index.js";
import { parseJson, requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import type { ContentAssetBinding } from "../application/content-binding.js";
import type { ContentDraft } from "../application/content-normalizer.js";
import type { StagedIngestBlobs } from "../application/ingest-blob-staging.js";
import { deriveExternalKey, fingerprintEntryRevision } from "../domain/content.js";
import type {
    ContentIngestPort,
    EntryStoryAssignmentWriterPort,
    PrepareIngestResult,
} from "../ports/content-ingest.port.js";
import { persistInitialContentRepresentation } from "./content-representation.js";

type ContentAssetKind = "image" | "video" | "audio";

function isContentAssetKind(kind: string): kind is ContentAssetKind {
    return kind === "image" || kind === "video" || kind === "audio";
}

/**
 * `content` 模块的事务内入库与 Entry 归属写入适配器。
 * 只写 `content` 拥有的表（Observation / Entry / EntryRevision / ContentRepresentation / Asset / entry_search FTS5），
 * 不碰 Story 或 Run/DomainEvent。
 */
export class PrismaContentIngestAdapter implements ContentIngestPort, EntryStoryAssignmentWriterPort {
    constructor(private readonly prisma: PrismaClient) {}

    async prepareAndStageEntry(
        tx: TransactionContext,
        input: {
            sourceId: string;
            runId: string | null;
            workflowRunId?: string;
            triggerKind?: IngestTriggerKind;
            ingestCommandId?: string;
            item: NormalizedIngestItem;
            stagedBlobs: StagedIngestBlobs;
        },
    ): Promise<PrepareIngestResult> {
        const db = requirePrismaTx(tx);
        const externalKey = deriveExternalKey(input.item);
        const contentFingerprint = fingerprintEntryRevision({
            title: input.item.title,
            summary: input.item.summary,
            contentText: input.item.contentText,
            webUrl: input.item.webUrl,
            kind: input.item.kind,
            publisher: input.item.publisher,
            contentSource: input.item.contentSource,
        });
        const publishedAtJson = input.item.publishedAt ? JSON.stringify(input.item.publishedAt) : null;
        const updatedAtJson = input.item.updatedAt ? JSON.stringify(input.item.updatedAt) : null;
        const sourcePublishedAt = temporalProjection(input.item.publishedAt);
        const sourcePublishedAtDate = sourcePublishedAt ? new Date(sourcePublishedAt) : null;
        const publisherJson = input.item.publisher ? JSON.stringify(input.item.publisher) : null;
        const metricsJson = input.item.metrics ? JSON.stringify(input.item.metrics) : null;

        const existingByCommand = input.ingestCommandId
            ? await db.observation.findUnique({ where: { ingestCommandId: input.ingestCommandId } })
            : null;
        if (existingByCommand) {
            const savedResult = parseJson<PersistIngestItemResult>(existingByCommand.ingestResultJson);
            return {
                kind: "idempotent",
                result: savedResult ?? {
                    createdEntry: false,
                    revisedEntry: false,
                    duplicateObservation: true,
                },
            };
        }

        const existingObservation = input.runId === null
            ? null
            : await db.observation.findFirst({
                where: {
                    sourceInstanceId: input.sourceId,
                    runId: input.runId,
                    externalKey,
                },
            });
        if (existingObservation) {
            return {
                kind: "duplicate_in_run",
                result: {
                    createdEntry: false,
                    revisedEntry: false,
                    duplicateObservation: true,
                },
            };
        }

        const existingEntry = await db.entry.findUnique({
            where: {
                sourceInstanceId_canonicalExternalId: {
                    sourceInstanceId: input.sourceId,
                    canonicalExternalId: externalKey,
                },
            },
            include: { currentRevision: true },
        });
        const observation = await db.observation.create({
            data: {
                sourceInstanceId: input.sourceId,
                runId: input.runId,
                workflowRunId: input.workflowRunId ?? null,
                ingestCommandId: input.ingestCommandId ?? null,
                ingestResultJson: null,
                entryId: existingEntry?.id,
                externalId: input.item.externalId ?? null,
                externalKey,
                externalRevision: contentFingerprint,
                eventKind: existingEntry ? "update" : "create",
                sourceLocatorJson: JSON.stringify(input.item.sourceLocator),
                discoveryContextJson: JSON.stringify({
                    kind: input.triggerKind ?? "manual",
                    channel: input.item.discoveryChannel ?? "unknown",
                }),
                webUrl: input.item.webUrl,
                payloadBlobKey: input.stagedBlobs.rawPayload.key,
                contentSourceBlobKey: input.stagedBlobs.contentSource?.key ?? null,
                title: input.item.title,
                contentText: input.item.contentText,
                contentFingerprint,
                contentKind: input.item.kind,
                publisherJson,
                metricsJson,
                publishedAtJson,
                updatedAtJson,
                sourcePublishedAt: sourcePublishedAtDate,
            },
        });

        if (existingEntry?.currentRevision?.contentFingerprint === contentFingerprint) {
            const revisionUpdate: {
                publishedAtJson?: string;
                updatedAtJson?: string;
                sourcePublishedAt?: Date;
            } = {};
            if (
                sourcePublishedAtDate
                && existingEntry.currentRevision.sourcePublishedAt?.getTime() !== sourcePublishedAtDate.getTime()
            ) {
                revisionUpdate.publishedAtJson = publishedAtJson ?? undefined;
                revisionUpdate.sourcePublishedAt = sourcePublishedAtDate;
            }
            if (updatedAtJson && existingEntry.currentRevision.updatedAtJson !== updatedAtJson) {
                revisionUpdate.updatedAtJson = updatedAtJson;
            }
            if (Object.keys(revisionUpdate).length > 0) {
                await db.entryRevision.update({
                    where: { id: existingEntry.currentRevision.id },
                    data: revisionUpdate,
                });
            }
            if (metricsJson) {
                await db.entry.update({
                    where: { id: existingEntry.id },
                    data: { metricsJson },
                });
            }
            return {
                kind: "unchanged",
                result: {
                    createdEntry: false,
                    revisedEntry: false,
                    duplicateObservation: true,
                },
            };
        }

        const entry = existingEntry ?? await db.entry.create({
            data: {
                sourceInstanceId: input.sourceId,
                canonicalExternalId: externalKey,
            },
        });
        if (!existingEntry) {
            await db.observation.update({
                where: { id: observation.id },
                data: { entryId: entry.id },
            });
        }
        const revisionNumber = (existingEntry?.currentRevision?.revision ?? 0) + 1;
        const revision = await db.entryRevision.create({
            data: {
                entryId: entry.id,
                revision: revisionNumber,
                evidenceObservationId: observation.id,
                title: input.item.title,
                summary: input.item.summary,
                contentText: input.item.contentText,
                contentFingerprint,
                contentKind: input.item.kind,
                publisherJson,
                publishedAtJson,
                updatedAtJson,
                webUrl: input.item.webUrl,
                sourcePublishedAt: sourcePublishedAtDate,
            },
        });

        return {
            kind: "write",
            observationId: observation.id,
            entryId: entry.id,
            existingEntry: Boolean(existingEntry),
            existingStoryId: existingEntry?.storyId ?? null,
            revisionId: revision.id,
            metricsJson,
        };
    }

    async finalizeIngestedEntry(
        tx: TransactionContext,
        input: {
            observationId: string;
            entryId: string;
            existingEntry: boolean;
            revisionId: string;
            storyId: string;
            metricsJson: string | null;
            ingestCommandId?: string;
            item: NormalizedIngestItem;
            contentDraft?: ContentDraft;
            stagedBlobs: StagedIngestBlobs;
        },
    ): Promise<PersistIngestItemResult> {
        const db = requirePrismaTx(tx);
        await db.entry.update({
            where: { id: input.entryId },
            data: {
                storyId: input.storyId,
                currentRevisionId: input.revisionId,
                ...(input.metricsJson ? { metricsJson: input.metricsJson } : {}),
            },
        });

        const contentAssets: ContentAssetBinding[] = [];
        for (const asset of input.stagedBlobs.assets) {
            const savedAsset = await db.asset.create({
                data: {
                    entryRevisionId: input.revisionId,
                    kind: asset.kind,
                    status: asset.status,
                    sourceUrl: asset.sourceUrl,
                    storageKey: asset.storageKey,
                    mimeType: asset.mimeType,
                    byteSize: asset.byteSize,
                    errorMessage: asset.errorMessage ?? null,
                    errorCode: asset.errorCode ?? null,
                    attemptCount: asset.attemptCount ?? 0,
                },
            });
            if (isContentAssetKind(asset.kind) && asset.sourceUrl !== null) {
                contentAssets.push({ id: savedAsset.id, kind: asset.kind, sourceUrl: asset.sourceUrl });
            }
        }
        if (input.contentDraft) {
            await persistInitialContentRepresentation(db, input.revisionId, input.contentDraft, contentAssets);
        }

        await db.$executeRawUnsafe(
            "DELETE FROM entry_search WHERE entry_id = ?",
            input.entryId,
        );
        await db.$executeRawUnsafe(
            "INSERT INTO entry_search (entry_id, title, content_text) VALUES (?, ?, ?)",
            input.entryId,
            input.item.title,
            input.item.contentText,
        );

        const result: PersistIngestItemResult = {
            createdEntry: !input.existingEntry,
            revisedEntry: input.existingEntry,
            duplicateObservation: false,
            storyId: input.storyId,
            entryId: input.entryId,
            entryRevisionId: input.revisionId,
        };
        if (input.ingestCommandId) {
            await db.observation.update({
                where: { id: input.observationId },
                data: { ingestResultJson: JSON.stringify(result) },
            });
        }
        return result;
    }

    async assignEntryToStory(tx: TransactionContext, entryId: string, storyId: string): Promise<void> {
        const db = requirePrismaTx(tx);
        await db.entry.update({
            where: { id: entryId },
            data: { storyId },
        });
    }

    async reassignEntriesByStory(
        tx: TransactionContext,
        obsoleteStoryId: string,
        canonicalStoryId: string,
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        await db.entry.updateMany({
            where: { storyId: obsoleteStoryId },
            data: { storyId: canonicalStoryId },
        });
    }

    async reassignEntriesByIds(
        tx: TransactionContext,
        entryIds: readonly string[],
        successorStoryId: string,
    ): Promise<void> {
        if (entryIds.length === 0) return;
        const db = requirePrismaTx(tx);
        await db.entry.updateMany({
            where: { id: { in: [...entryIds] } },
            data: { storyId: successorStoryId },
        });
    }
}
