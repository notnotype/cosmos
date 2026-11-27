import type { IngestTriggerKind } from "@cosmos/api-views";
import type { LoggerPort, NormalizedIngestItem } from "@cosmos/plugin-sdk";
import type { PersistIngestItemResult } from "../shared/primitives/index.js";
import { requirePrismaTx, type FileBlobStore, type UnitOfWork } from "../shared/storage/index.js";
import {
    stageIngestBlobs,
    type ContentDraft,
    type ContentIngestPort,
    type StagedIngestBlobs,
} from "../modules/content/index.js";
import type { StoryProjectionWriterPort } from "../modules/story/index.js";
import {
    assertWorkflowActionFenceInTx,
    type DomainEventWriterPort,
    type HostActionExecutionFence,
    type PrismaRunsAdapter,
} from "../modules/workflow/index.js";

export interface PersistIngestItemCommand {
    sourceId: string;
    runId: string | null;
    workflowRunId?: string;
    triggerKind?: IngestTriggerKind;
    fence?: HostActionExecutionFence;
    ingestCommandId?: string;
    item: NormalizedIngestItem;
    contentDraft?: ContentDraft;
    stagedBlobs?: StagedIngestBlobs;
}

/**
 * 跨模块事务 #46 采集单条内容入库编排：
 * - Blob 落盘留在 SQLite 事务外；
 * - 事务内经单一 `UnitOfWork` 依次调用 `content`（Observation/Entry/Revision/Asset/FTS5）、
 *   `story`（Story/StoryRevision 投影）与 `workflow`（Run 计数 + DomainEvent）。
 */
export class IngestPersistenceOrchestrator {
    constructor(
        private readonly uow: UnitOfWork,
        private readonly blobs: FileBlobStore,
        private readonly contentIngest: ContentIngestPort,
        private readonly storyProjection: StoryProjectionWriterPort,
        private readonly runs: PrismaRunsAdapter,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly logger?: LoggerPort,
    ) {}

    async persistIngestItemInternal(input: PersistIngestItemCommand): Promise<PersistIngestItemResult> {
        const stagedBlobs = input.stagedBlobs ?? await stageIngestBlobs(input.item, {
            put: async (bytes, options) => {
                try {
                    return await this.blobs.put(bytes, options);
                } catch (error) {
                    this.logger?.error("storage.blob.put.failed", {
                        sourceId: input.sourceId,
                        runId: input.runId,
                        byteSize: bytes.byteLength,
                    }, error);
                    throw error;
                }
            },
        });

        return this.uow.run(async (tx) => {
            if (input.fence && input.workflowRunId) {
                await assertWorkflowActionFenceInTx(tx, input.fence, input.workflowRunId);
            }

            const prepared = await this.contentIngest.prepareAndStageEntry(tx, {
                sourceId: input.sourceId,
                runId: input.runId,
                workflowRunId: input.workflowRunId,
                triggerKind: input.triggerKind,
                ingestCommandId: input.ingestCommandId,
                item: input.item,
                stagedBlobs,
            });

            if (prepared.kind === "idempotent" || prepared.kind === "duplicate_in_run") {
                return prepared.result;
            }

            if (prepared.kind === "unchanged") {
                if (input.runId) {
                    const db = requirePrismaTx(tx);
                    await db.run.update({
                        where: { id: input.runId },
                        data: {
                            itemCount: { increment: 1 },
                            duplicateObservationCount: { increment: 1 },
                        },
                    });
                }
                return prepared.result;
            }

            const { storyId } = await this.storyProjection.projectIngestedEntry(tx, {
                entryId: prepared.entryId,
                revisionId: prepared.revisionId,
                existingStoryId: prepared.existingStoryId,
                runId: input.runId,
                workflowRunId: input.workflowRunId,
                item: input.item,
            });

            const result = await this.contentIngest.finalizeIngestedEntry(tx, {
                observationId: prepared.observationId,
                entryId: prepared.entryId,
                existingEntry: prepared.existingEntry,
                revisionId: prepared.revisionId,
                storyId,
                metricsJson: prepared.metricsJson,
                ingestCommandId: input.ingestCommandId,
                item: input.item,
                contentDraft: input.contentDraft,
                stagedBlobs,
            });

            await this.domainEvents.append(tx, {
                type: prepared.existingEntry ? "entry.revised.v1" : "entry.created.v1",
                aggregateType: "Entry",
                aggregateId: prepared.entryId,
                runId: input.runId,
                workflowRunId: input.workflowRunId ?? null,
                payload: {
                    observationId: prepared.observationId,
                    entryId: prepared.entryId,
                    revisionId: prepared.revisionId,
                    storyId,
                },
            });
            await this.domainEvents.append(tx, {
                type: "feed.updated.v1",
                aggregateType: "Feed",
                aggregateId: storyId,
                runId: input.runId,
                workflowRunId: input.workflowRunId,
                payload: {
                    storyId,
                    entryId: prepared.entryId,
                    revisionId: prepared.revisionId,
                },
            });

            if (input.runId) {
                await this.runs.incrementRunIngestCounters(tx, {
                    runId: input.runId,
                    createdEntry: !prepared.existingEntry,
                    revisedEntry: prepared.existingEntry,
                });
            }
            return result;
        });
    }

    async persistWorkflowIngestItem(input: {
        sourceId: string;
        workflowRunId: string;
        triggerKind: IngestTriggerKind;
        item: NormalizedIngestItem;
        contentDraft?: ContentDraft;
        stagedBlobs?: StagedIngestBlobs;
        fence: HostActionExecutionFence;
        idempotencyKey: string;
    }): Promise<PersistIngestItemResult> {
        return this.persistIngestItemInternal({
            sourceId: input.sourceId,
            runId: null,
            workflowRunId: input.workflowRunId,
            triggerKind: input.triggerKind,
            item: input.item,
            contentDraft: input.contentDraft,
            stagedBlobs: input.stagedBlobs,
            fence: input.fence,
            ingestCommandId: input.idempotencyKey,
        });
    }

    async persistIngestItem(input: {
        sourceId: string;
        runId: string;
        item: NormalizedIngestItem;
        contentDraft?: ContentDraft;
        stagedBlobs?: StagedIngestBlobs;
    }): Promise<PersistIngestItemResult> {
        try {
            return await this.persistIngestItemInternal({
                sourceId: input.sourceId,
                runId: input.runId,
                item: input.item,
                contentDraft: input.contentDraft,
                stagedBlobs: input.stagedBlobs,
            });
        } catch (error) {
            this.logger?.error("storage.ingest_item.failed", {
                sourceId: input.sourceId,
                runId: input.runId,
                externalId: input.item.externalId ?? null,
            }, error);
            throw error;
        }
    }
}
