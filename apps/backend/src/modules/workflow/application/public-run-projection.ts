import { z } from "zod";
import {
    ingestTriggerEvidenceSchema,
    ingestTriggerKindSchema,
    type RunStatus,
} from "@cosmos/api-views";
import type { WorkflowEnvelope } from "./workflow-host.js";

export const productRunSchema = z.object({
    sourceId: z.string().nullable().optional(),
    triggerKind: ingestTriggerKindSchema.optional(),
    triggerEvidence: ingestTriggerEvidenceSchema.optional(),
    itemCount: z.number().int().nonnegative().optional(),
    createdEntryCount: z.number().int().nonnegative().optional(),
    revisedEntryCount: z.number().int().nonnegative().optional(),
    error: z.string().nullable().optional(),
}).passthrough();

export function toProductWorkflowRunStatus(status: WorkflowEnvelope["status"]): RunStatus {
    switch (status) {
        case "queued":
            return "queued";
        case "running":
        case "waiting":
            return "running";
        case "completed":
            return "succeeded";
        case "failed":
            return "failed";
        case "cancelled":
            return "cancelled";
    }
}

export function toPublicWorkflowRun(envelope: WorkflowEnvelope) {
    const parsedProductRun = productRunSchema.safeParse(envelope.productRun);
    const productRun = parsedProductRun.success ? parsedProductRun.data : {};
    const triggerKind = productRun.triggerKind ?? "manual";
    return {
        id: envelope.runId,
        sourceId: productRun.sourceId ?? null,
        triggerKind,
        // 触发原因（AUT-004）：manual/schedule 的 Run 没有证据，显式给 null，让产品面
        // 能区分「这一类触发没有原因可展示」与「投影漏了这个字段」。
        triggerEvidence: productRun.triggerEvidence ?? null,
        status: toProductWorkflowRunStatus(envelope.status),
        createdAt: envelope.createdAt,
        startedAt: envelope.startedAt,
        finishedAt: envelope.finishedAt,
        itemCount: productRun.itemCount ?? 0,
        createdEntryCount: productRun.createdEntryCount ?? 0,
        revisedEntryCount: productRun.revisedEntryCount ?? 0,
        error: productRun.error ?? null,
    };
}

