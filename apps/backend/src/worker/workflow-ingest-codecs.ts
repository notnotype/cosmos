import {
    normalizedIngestItemSchema,
    type NormalizedIngestItemContract,
} from "@cosmos/api-views";
import {
    ConnectorExecutionError,
    type NormalizedIngestItem,
} from "@cosmos/plugin-sdk";
import type { JsonValue } from "@notnotype/nb-workflow";
import {
    ActionExecutionError,
    type ActionExecutionContext,
    type HostActionExecutionContext,
} from "../modules/workflow/index.js";
import { readVerifiedBlob } from "../shared/storage/index.js";
import type { WorkflowBlobStore } from "./workflow-ingest-types.js";

export function requireHostContext(context: ActionExecutionContext): HostActionExecutionContext {
    if (!("fence" in context)) {
        throw new ActionExecutionError(
            "invalid_input",
            "Host ingest Action requires a dual lease fence.",
            false,
        );
    }
    return context as HostActionExecutionContext;
}

export async function toJsonItem(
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
        ...(item.discoveryChannel === undefined ? {} : { discoveryChannel: item.discoveryChannel }),
        rawPayload: item.rawPayload,
        ...(item.rawPayloadMimeType === undefined ? {} : { rawPayloadMimeType: item.rawPayloadMimeType }),
        assets,
    });
}

export async function fromJsonItem(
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

export async function readVerifiedBlobAsActionError(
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

export function mapConnectorError(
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

export function asJson(value: unknown): JsonValue {
    return value as JsonValue;
}
