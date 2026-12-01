import { readVerifiedBlob } from "../shared/storage/index.js";
import { toBlobRef } from "../modules/workflow/index.js";
import { z } from "zod";
import {
    ingestTriggerEvidenceSchema,
    ingestTriggerKindSchema,
    knowledgeEnqueuePostIngestInputSchema,
    knowledgeEnqueuePostIngestOutputSchema,
    libraryIngestInputSchema,
    libraryIngestOutputSchema,
    mediaRetryApplyInputSchema,
    mediaRetryApplyOutputSchema,
    mediaRetryFetchInputSchema,
    mediaRetryFetchOutputSchema,
    normalizedIngestItemSchema,
    sourceCheckpointInputSchema,
    sourceCheckpointOutputSchema,
    sourceExecutionSnapshotSchema,
    sourceFetchInputSchema,
    sourceFetchOutputSchema,
    type ActionDefinition,
    type IngestTriggerKind,
    type KnowledgeEnqueuePostIngestOutput,
    type LibraryIngestOutput,
    type MediaRetryApplyOutput,
    type MediaRetryFetchOutput,
    type NormalizedIngestItemContract,
    type PostIngestKnowledgeCandidate,
    type SourceCheckpointOutput,
    type SourceFetchOutput,
} from "@cosmos/api-views";
import type { NormalizedIngestItem } from "@cosmos/plugin-sdk";
import {
    type JsonValue,
    type WorkflowDefinition,
} from "@notnotype/nb-workflow";
import {
    ActionExecutionError,
    type ActionExecutionContext,
    type HostActionExecutionContext,
    type HostActionExecutionFence,
    type RegisteredAction,
} from "../modules/workflow/index.js";
import {
    ConnectorExecutionError,
} from "@cosmos/plugin-sdk";
import type {
    SourceExecutionSnapshot,
} from "@cosmos/api-views";
import { acquireItemsSkippingUnchanged } from "../modules/content/index.js";
import { prepareContentItem } from "../modules/content/index.js";
import type { ContentDraft } from "../modules/content/index.js";
import { stageIngestBlobs, type StagedIngestBlobs } from "../modules/content/index.js";
import { mediaDownloadCapability, resolveMediaPolicy } from "../modules/content/index.js";
import type { MediaAcquirer, MediaRetrier, MediaRetryOutcome } from "../modules/content/index.js";
import type {
    ConnectorResolver,
    ConnectorStateHandle,
    IngestConnector,
} from "@cosmos/plugin-sdk";
import type {
    CosmosRepository,
} from "../composition/repository-port.js";
import type {
    LoggerPort,
} from "@cosmos/plugin-sdk";
import type {
    PersistIngestItemResult,
} from "../shared/primitives/index.js";

export * from "./workflow-ingest-types.js";
import {
    ingestWorkflowReference,
    ingestRequiredActionReferences,
    ingestFetchActionReference,
    ingestPersistActionReference,
    ingestCheckpointActionReference,
    ingestMediaRetryFetchActionReference,
    ingestMediaRetryApplyActionReference,
    ingestKnowledgeEnqueueActionReference,
    ingestFetchActionManifestHash,
    ingestPersistActionManifestHash,
    ingestCheckpointActionManifestHash,
    ingestMediaRetryFetchActionManifestHash,
    ingestMediaRetryApplyActionManifestHash,
    ingestKnowledgeEnqueueActionManifestHash,
    ingestWorkflowInputSchema,
    type IngestWorkflowDefinition,
    type IngestWorkflowInput,
    type IngestWorkflowOutput,
    type WorkflowBlobStore,
    type WorkflowIngestDomainPort,
    type IngestActionOptions,
} from "./workflow-ingest-types.js";
import { ingestWorkflowManifestHash } from "../modules/workflow/index.js";

export function createIngestWorkflowDefinition(): IngestWorkflowDefinition {
    return {
        key: "cosmos.ingest",
        version: "1",
        manifestHash: ingestWorkflowManifestHash,
        requires: {
            durability: "durable",
            processRestart: true,
            concurrentExecution: true,
            multiWorker: true,
            leases: true,
            externalReceipts: true,
            valueReferences: true,
        },
        inputSchema: ingestWorkflowInputSchema,
        requiredActionRefs: ingestRequiredActionReferences,
        run: async (workflow, rawInput) => {
            const input = ingestWorkflowInputSchema.parse(rawInput);
            const page = sourceFetchOutputSchema.parse(await workflow.callAction<JsonValue>(
                ingestFetchActionReference,
                asJson({ source: input.source, cursor: input.cursor }),
                { key: "source.fetch" },
            ));
            // Retry degraded media stored by earlier runs. This runs before the
            // page is persisted so "retry" means "next collection of this
            // source", never an immediate second attempt on the same bytes
            // (ADR-0015 decisions 1 and 5).
            const retryPolicy = resolveMediaPolicy(input.source.mediaPolicy);
            let mediaRetryCandidateCount = 0;
            let mediaRetryAppliedCount = 0;
            if (retryPolicy.retry.maxAttempts > 0) {
                const retryPage = await workflow.callAction<MediaRetryFetchOutput>(
                    ingestMediaRetryFetchActionReference,
                    asJson({
                        sourceId: input.source.id,
                        maxAttempts: retryPolicy.retry.maxAttempts,
                        budgetBytes: Math.max(
                            0,
                            retryPolicy.maxRunBytes - (page.mediaBytesUsed ?? 0),
                        ),
                        policy: {
                            images: retryPolicy.images,
                            maxFileBytes: retryPolicy.maxFileBytes,
                            maxRunBytes: retryPolicy.maxRunBytes,
                        },
                    }),
                    { key: "media.retry.fetch" },
                );
                mediaRetryCandidateCount = retryPage.candidateCount;
                if (retryPage.outcomes.length > 0) {
                    const applied = await workflow.callAction<MediaRetryApplyOutput>(
                        ingestMediaRetryApplyActionReference,
                        asJson({ outcomes: retryPage.outcomes }),
                        { key: "media.retry.apply" },
                    );
                    mediaRetryAppliedCount = applied.appliedCount;
                }
            }
            let createdEntryCount = 0;
            let revisedEntryCount = 0;
            let duplicateObservationCount = 0;
            const knowledgeCandidates: PostIngestKnowledgeCandidate[] = [];
            for (const [index, item] of page.items.entries()) {
                const result = await workflow.callAction<LibraryIngestOutput>(
                    ingestPersistActionReference,
                    asJson({
                        sourceId: input.source.id,
                        triggerKind: input.triggerKind,
                        item,
                    }),
                    { key: `library.ingest:${index}` },
                );
                if (result.createdEntry) createdEntryCount += 1;
                if (result.revisedEntry) revisedEntryCount += 1;
                if (result.duplicateObservation) duplicateObservationCount += 1;
                if (
                    (result.createdEntry || result.revisedEntry)
                    && result.storyId
                    && result.entryId
                    && result.entryRevisionId
                ) {
                    knowledgeCandidates.push({
                        storyId: result.storyId,
                        entryId: result.entryId,
                        entryRevisionId: result.entryRevisionId,
                        triggerReason: result.createdEntry ? "created" : "revised",
                    });
                }
            }
            const checkpoint = await workflow.callAction<SourceCheckpointOutput>(
                ingestCheckpointActionReference,
                asJson({
                    planId: input.source.planId,
                    cursor: page.nextCursor,
                    expectedRevision: input.checkpointRevision,
                    itemCount: page.items.length,
                }),
                { key: "collection-plan.checkpoint" },
            );
            let knowledgeOutcome: KnowledgeEnqueuePostIngestOutput | null = null;
            if (input.source.knowledgePolicy?.enabled === true && knowledgeCandidates.length > 0) {
                knowledgeOutcome = await workflow.callAction<KnowledgeEnqueuePostIngestOutput>(
                    ingestKnowledgeEnqueueActionReference,
                    asJson({
                        planId: input.source.planId,
                        sourceId: input.source.id,
                        policy: input.source.knowledgePolicy,
                        candidates: knowledgeCandidates,
                    }),
                    { key: "knowledge.enqueue-post-ingest" },
                );
            }
            await workflow.checkpoint(asJson({
                sourceId: input.source.id,
                nextCursor: checkpoint.cursor,
                checkpointRevision: checkpoint.revision,
                checkpointCommitted: checkpoint.committed,
                itemCount: page.items.length,
            }), { key: "ingest-page" });
            await workflow.emit({
                type: "ingest.page.persisted",
                version: "v1",
                payload: asJson({
                    sourceId: input.source.id,
                    triggerKind: input.triggerKind,
                    itemCount: page.items.length,
                    nextCursor: checkpoint.cursor,
                    checkpointRevision: checkpoint.revision,
                    checkpointCommitted: checkpoint.committed,
                    knowledgeEnqueuedCount: knowledgeOutcome?.enqueuedRunIds.length ?? 0,
                }),
            }, { key: "ingest.page.persisted" });
            return asJson({
                itemCount: page.items.length,
                createdEntryCount,
                revisedEntryCount,
                duplicateObservationCount,
                mediaRetryCandidateCount,
                mediaRetryAppliedCount,
                nextCursor: checkpoint.cursor,
                checkpointRevision: checkpoint.revision,
                checkpointCommitted: checkpoint.committed,
                knowledgeEnqueuedCount: knowledgeOutcome?.enqueuedRunIds.length ?? 0,
                knowledgeStatus: knowledgeOutcome?.status ?? "skipped_disabled",
            });
        },
    };
}

export function createIngestActions(options: IngestActionOptions): readonly RegisteredAction[] {
    const sourceFetch: ActionDefinition = {
        ref: ingestFetchActionReference,
        manifestHash: ingestFetchActionManifestHash,
        kind: "connector",
        description: "Fetch one immutable source snapshot page.",
        capabilities: ["source:read"],
        executionPlacement: "trusted_worker",
        inputSchema: sourceFetchInputSchema,
        outputSchema: sourceFetchOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: false,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 3,
                backoffMs: 1_000,
                retryableErrors: ["dependency_unavailable", "timeout", "rate_limited"],
            },
        },
    };
    const libraryIngest: ActionDefinition = {
        ref: ingestPersistActionReference,
        manifestHash: ingestPersistActionManifestHash,
        kind: "library",
        description: "Persist one normalized item under the dual host fence.",
        capabilities: ["library:write"],
        executionPlacement: "host",
        inputSchema: libraryIngestInputSchema,
        outputSchema: libraryIngestOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 3,
                backoffMs: 1_000,
            },
        },
    };
    const checkpoint: ActionDefinition = {
        ref: ingestCheckpointActionReference,
        manifestHash: ingestCheckpointActionManifestHash,
        kind: "control",
        description: "Commit a source cursor with revision CAS.",
        capabilities: ["source:checkpoint"],
        executionPlacement: "host",
        inputSchema: sourceCheckpointInputSchema,
        outputSchema: sourceCheckpointOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 3,
                backoffMs: 1_000,
            },
        },
    };
    const mediaRetryFetch: ActionDefinition = {
        ref: ingestMediaRetryFetchActionReference,
        manifestHash: ingestMediaRetryFetchActionManifestHash,
        kind: "connector",
        description: "Re-download retryable degraded media of one source.",
        capabilities: ["source:read"],
        executionPlacement: "trusted_worker",
        inputSchema: mediaRetryFetchInputSchema,
        outputSchema: mediaRetryFetchOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: false,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 2,
                backoffMs: 1_000,
                retryableErrors: ["dependency_unavailable", "timeout", "rate_limited"],
            },
        },
    };
    const mediaRetryApply: ActionDefinition = {
        ref: ingestMediaRetryApplyActionReference,
        manifestHash: ingestMediaRetryApplyActionManifestHash,
        kind: "library",
        description: "Apply retry outcomes to stored Asset rows under the host fence.",
        capabilities: ["library:write"],
        executionPlacement: "host",
        inputSchema: mediaRetryApplyInputSchema,
        outputSchema: mediaRetryApplyOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: true,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 3,
                backoffMs: 1_000,
            },
        },
    };
    const knowledgeEnqueuePostIngest: ActionDefinition = {
        ref: ingestKnowledgeEnqueueActionReference,
        manifestHash: ingestKnowledgeEnqueueActionManifestHash,
        kind: "library",
        description: "Enqueue post-ingest story understanding runs according to the frozen plan policy.",
        capabilities: ["workflow:execute"],
        executionPlacement: "host",
        inputSchema: knowledgeEnqueuePostIngestInputSchema,
        outputSchema: knowledgeEnqueuePostIngestOutputSchema,
        execution: {
            idempotent: true,
            supportsCancellation: false,
            timeoutMs: null,
            retryPolicy: {
                maxAttempts: 2,
                backoffMs: 1_000,
            },
        },
    };
    return [
        {
            definition: sourceFetch,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = sourceFetchInputSchema.parse(input);
                // 连接器只吃不可变执行快照（connector-ports），产品读投影
                // （最近运行/错误）不进这条路径。
                const source = parsed.source;
                let connector: IngestConnector;
                try {
                    connector = options.resolveConnector(source);
                } catch (error) {
                    throw mapConnectorError(error, source.kind, "validate");
                }
                try {
                    connector.validate(source);
                } catch (error) {
                    throw mapConnectorError(error, connector.id, "validate");
                }
                let page: Awaited<ReturnType<IngestConnector["fetchItems"]>>;
                try {
                    page = await connector.fetchItems({
                        source,
                        cursor: parsed.cursor,
                        idempotencyKey: context.idempotencyKey,
                        signal: context.signal,
                        state: await options.connectorState?.(source),
                    });
                } catch (error) {
                    throw mapConnectorError(error, connector.id, "fetch");
                }
                const preparedItems = page.items.map((item) => prepareContentItem(item).item);
                let acquiredItems: typeof page.items = preparedItems;
                if (
                    connector.capabilities.includes(mediaDownloadCapability)
                    && options.mediaAcquirer
                ) {
                    const unchanged = await options.unchangedItems.listContentUnchangedItems({
                        sourceId: parsed.source.id,
                        items: preparedItems,
                    });
                    acquiredItems = await acquireItemsSkippingUnchanged(
                        options.mediaAcquirer,
                        preparedItems,
                        unchanged,
                        {
                            signal: context.signal,
                            // Policy comes from this Run's frozen execution
                            // snapshot, so editing the plan never affects a
                            // queued Run (ADR-0014 decision 4).
                            policy: resolveMediaPolicy(source.mediaPolicy),
                        },
                    );
                }
                try {
                    const items = await Promise.all(acquiredItems.map((item) => toJsonItem(item, options.blobs)));
                    // Sum of saved bytes; page-level URL memo means this can
                    // over-count a repeated URL, which only shrinks the retry
                    // budget and never exceeds the frozen per-run ceiling.
                    const mediaBytesUsed = items.reduce(
                        (sum, item) => sum + item.assets.reduce(
                            (assetSum, asset) => assetSum
                                + (asset.status === "saved" ? asset.byteSize ?? 0 : 0),
                            0,
                        ),
                        0,
                    );
                    return sourceFetchOutputSchema.parse({
                        items,
                        nextCursor: page.nextCursor,
                        mediaBytesUsed,
                    });
                } catch (error) {
                    throw mapConnectorError(error, connector.id, "payload");
                }
            },
        },
        {
            definition: libraryIngest,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = libraryIngestInputSchema.parse(input);
                const hostContext = requireHostContext(context);
                const prepared = prepareContentItem(await fromJsonItem(parsed.item, options.blobs));
                const item = prepared.item;
                return libraryIngestOutputSchema.parse(await options.domain.persistWorkflowIngestItem({
                    sourceId: parsed.sourceId,
                    workflowRunId: hostContext.fence.workflowRunId,
                    triggerKind: parsed.triggerKind,
                    item,
                    contentDraft: prepared.draft,
                    stagedBlobs: await stageIngestBlobs(item, options.blobs),
                    fence: hostContext.fence,
                    idempotencyKey: context.idempotencyKey,
                }));
            },
        },
        {
            definition: checkpoint,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = sourceCheckpointInputSchema.parse(input);
                const hostContext = requireHostContext(context);
                return sourceCheckpointOutputSchema.parse(await options.domain.setWorkflowIngestCheckpoint({
                    planId: parsed.planId,
                    workflowRunId: hostContext.fence.workflowRunId,
                    cursor: parsed.cursor,
                    expectedRevision: parsed.expectedRevision,
                    itemCount: parsed.itemCount,
                    fence: hostContext.fence,
                    idempotencyKey: context.idempotencyKey,
                }));
            },
        },
        {
            definition: mediaRetryFetch,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = mediaRetryFetchInputSchema.parse(input);
                if (!options.mediaRetrier || !options.retryCandidates) {
                    return mediaRetryFetchOutputSchema.parse({
                        candidateCount: 0,
                        outcomes: [],
                    });
                }
                const candidates = await options.retryCandidates.listRetryableMediaAssets({
                    sourceId: parsed.sourceId,
                    maxAttempts: parsed.maxAttempts,
                });
                const outcomes = await options.mediaRetrier.retryAssets(candidates, {
                    signal: context.signal,
                    policy: {
                        images: parsed.policy.images,
                        maxFileBytes: parsed.policy.maxFileBytes,
                        maxRunBytes: parsed.policy.maxRunBytes,
                        retry: { maxAttempts: parsed.maxAttempts },
                    },
                    budgetBytes: parsed.budgetBytes,
                });
                const attemptCountByAsset = new Map(
                    candidates.map((candidate) => [candidate.assetId, candidate.attemptCount]),
                );
                const payload = await Promise.all(outcomes.map(async (outcome) => ({
                    assetId: outcome.assetId,
                    attemptCount: attemptCountByAsset.get(outcome.assetId) ?? 0,
                    status: outcome.status,
                    mimeType: outcome.status === "saved" ? outcome.mimeType : null,
                    blobRef: outcome.status === "saved"
                        ? await toBlobRef(outcome.content, outcome.mimeType, options.blobs)
                        : null,
                    errorCode: outcome.status === "saved" ? null : outcome.errorCode,
                    errorMessage: outcome.status === "saved" ? null : outcome.errorMessage,
                })));
                return mediaRetryFetchOutputSchema.parse({
                    candidateCount: candidates.length,
                    outcomes: payload,
                });
            },
        },
        {
            definition: mediaRetryApply,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = mediaRetryApplyInputSchema.parse(input);
                const hostContext = requireHostContext(context);
                let appliedCount = 0;
                let skippedCount = 0;
                for (const outcome of parsed.outcomes) {
                    const applied = await options.domain.applyMediaRetryOutcome({
                        workflowRunId: hostContext.fence.workflowRunId,
                        fence: hostContext.fence,
                        expectedAttemptCount: outcome.attemptCount,
                        outcome: outcome.status === "saved"
                            ? {
                                assetId: outcome.assetId,
                                status: "saved",
                                content: await readVerifiedBlobAsActionError(options.blobs, outcome.blobRef!),
                                mimeType: outcome.mimeType ?? "application/octet-stream",
                            }
                            : {
                                assetId: outcome.assetId,
                                status: outcome.status,
                                errorCode: outcome.errorCode!,
                                errorMessage: outcome.errorMessage ?? "媒体重试失败",
                            },
                    });
                    if (applied) {
                        appliedCount += 1;
                    } else {
                        skippedCount += 1;
                    }
                }
                return mediaRetryApplyOutputSchema.parse({ appliedCount, skippedCount });
            },
        },
        {
            definition: knowledgeEnqueuePostIngest,
            handler: async (input: unknown, context: ActionExecutionContext) => {
                const parsed = knowledgeEnqueuePostIngestInputSchema.parse(input);
                const hostContext = requireHostContext(context);
                if (!options.knowledgeEnqueuer) {
                    return knowledgeEnqueuePostIngestOutputSchema.parse({
                        status: "skipped_disabled",
                        enqueuedRunIds: [],
                        enqueuedStoryIds: [],
                        skippedStoryCount: 0,
                        cappedStoryCount: 0,
                    });
                }
                const outcome = await options.knowledgeEnqueuer.enqueueForIngestRun({
                    ...parsed,
                    ingestWorkflowRunId: hostContext.fence.workflowRunId,
                    fence: hostContext.fence,
                });
                return knowledgeEnqueuePostIngestOutputSchema.parse(outcome);
            },
        },
    ];
}


function requireHostContext(context: ActionExecutionContext): HostActionExecutionContext {
    if (!("fence" in context)) {
        throw new ActionExecutionError(
            "invalid_input",
            "Host ingest Action requires a dual lease fence.",
            false,
        );
    }
    return context as HostActionExecutionContext;
}

async function toJsonItem(
    item: NormalizedIngestItem,
    blobs: WorkflowBlobStore,
): Promise<NormalizedIngestItemContract> {
    const assets = await Promise.all(item.assets.map(async (asset) => {
        if (!asset.content || asset.status !== "saved") {
            return {
                kind: asset.kind,
                sourceUrl: asset.sourceUrl,
                status: asset.status,
                mimeType: asset.mimeType,
                byteSize: asset.byteSize,
                blobRef: null,
                errorMessage: asset.errorMessage ?? null,
                errorCode: asset.errorCode ?? null,
                attemptCount: asset.attemptCount ?? 0,
            };
        }
        const stored = await blobs.put(asset.content, {
            mimeType: asset.mimeType ?? "application/octet-stream",
        });
        return {
            kind: asset.kind,
            sourceUrl: asset.sourceUrl,
            status: asset.status,
            mimeType: asset.mimeType,
            byteSize: asset.byteSize ?? stored.byteSize,
            blobRef: {
                key: stored.key,
                hash: stored.hash,
                byteSize: stored.byteSize,
                mediaType: stored.mimeType ?? asset.mimeType ?? "application/octet-stream",
            },
            errorMessage: null,
            errorCode: null,
            attemptCount: asset.attemptCount ?? 0,
        };
    }));
    return normalizedIngestItemSchema.parse({
        ...(item.externalId === undefined ? {} : { externalId: item.externalId }),
        title: item.title,
        summary: item.summary,
        contentText: item.contentText,
        ...(item.contentSource === undefined ? {} : { contentSource: item.contentSource }),
        webUrl: item.webUrl,
        kind: item.kind,
        publisher: item.publisher,
        metrics: item.metrics,
        publishedAt: item.publishedAt,
        ...(item.updatedAt === undefined ? {} : { updatedAt: item.updatedAt }),
        sourceLocator: item.sourceLocator,
        rawPayload: item.rawPayload,
        ...(item.rawPayloadMimeType === undefined ? {} : { rawPayloadMimeType: item.rawPayloadMimeType }),
        assets,
    });
}

async function fromJsonItem(
    item: NormalizedIngestItemContract,
    blobs: WorkflowBlobStore,
): Promise<NormalizedIngestItem> {
    return {
        ...item,
        assets: await Promise.all(item.assets.map(async (asset) => ({
            kind: asset.kind,
            sourceUrl: asset.sourceUrl,
            status: asset.status,
            mimeType: asset.mimeType,
            byteSize: asset.byteSize,
            errorMessage: asset.errorMessage ?? null,
            errorCode: asset.errorCode ?? null,
            attemptCount: asset.attemptCount ?? 0,
            content: asset.blobRef
                ? await readVerifiedBlobAsActionError(blobs, asset.blobRef)
                : null,
        }))),
    };

}
async function readVerifiedBlobAsActionError(
    blobs: WorkflowBlobStore,
    reference: { key: string; hash: string; byteSize: number; mediaType: string },
): Promise<Uint8Array> {
    try {
        return await readVerifiedBlob(blobs, reference);
    } catch (error) {
        throw new ActionExecutionError(
            "malformed_payload",
            error instanceof Error ? error.message : `BlobRef integrity check failed for ${reference.key}.`,
            false,
            { cause: error },
        );
    }
}

function mapConnectorError(
    error: unknown,
    connectorId: string,
    phase: "validate" | "fetch" | "payload",
): ActionExecutionError {
    if (error instanceof ActionExecutionError) return error;
    if (error instanceof ConnectorExecutionError) {
        return new ActionExecutionError(error.code, error.message, error.retryable, { cause: error });
    }
    if (phase === "payload" || isMalformedConnectorPayload(error)) {
        return new ActionExecutionError(
            "malformed_payload",
            `Connector ${connectorId} returned a malformed payload.`,
            false,
            { cause: error },
        );
    }
    if (phase === "fetch") {
        return new ActionExecutionError(
            "dependency_unavailable",
            `Connector ${connectorId} could not fetch the source.`,
            true,
            { cause: error },
        );
    }
    return new ActionExecutionError(
        "invalid_configuration",
        `Connector ${connectorId} rejected the source configuration.`,
        false,
        { cause: error },
    );
}

function isMalformedConnectorPayload(error: unknown): boolean {
    if (error instanceof SyntaxError) return true;
    if (typeof error !== "object" || error === null || !("name" in error)) return false;
    return error.name === "ZodError" || error.name === "XMLParserError";
}

function readWorkflowInput(value: JsonValue): IngestWorkflowInput | null {
    const parsed = ingestWorkflowInputSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

function asJson(value: unknown): JsonValue {
    return value as JsonValue;
}
