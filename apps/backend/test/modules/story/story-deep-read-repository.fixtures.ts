import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { HostActionExecutionFence } from "@cosmos/backend";
import { canonicalJson } from "@notnotype/nb-workflow";
import type { InputProjection } from "@cosmos/api-views";
import { PrismaCosmosRepository } from "../../../src/composition/index.js";
import type { EnqueueStoryDeepReadInput, PublishStoryDeepReadRevisionInput } from "../../../src/modules/story/adapters/story-deep-read-adapter.js";
import { deploySchema, sqliteUrl } from "../../../src/shared/storage/schema-template.js";

export type WithoutForeignKeysRunner = (fn: (client: PrismaClient) => Promise<void>) => Promise<void>;

export interface DeepReadTestHarness {
    setup(): Promise<void>;
    teardown(): Promise<void>;
    database(
        body: (
            repository: PrismaCosmosRepository,
            prisma: PrismaClient,
            second: PrismaCosmosRepository,
            withoutForeignKeys: WithoutForeignKeysRunner,
        ) => Promise<void>,
    ): Promise<void>;
}

export function createDeepReadTestHarness(prefix = "task43-s1b-"): DeepReadTestHarness {
    let root = "";
    let template = "";
    return {
        async setup(): Promise<void> {
            const parent = resolve(".agent/tmp");
            await mkdir(parent, { recursive: true });
            root = await mkdtemp(join(parent, prefix));
            template = join(root, "template.sqlite");
            await writeFile(template, new Uint8Array());
            deploySchema(template);
        },
        async teardown(): Promise<void> {
            if (root && root.startsWith(resolve(`.agent/tmp/${prefix}`))) {
                await rm(root, { recursive: true, force: true });
            }
        },
        async database(body): Promise<void> {
            const dir = join(root, randomUUID());
            await mkdir(dir);
            const file = join(dir, "cosmos.sqlite");
            await copyFile(template, file);
            const prisma = new PrismaClient({ datasources: { db: { url: sqliteUrl(file) } } });
            const other = new PrismaClient({ datasources: { db: { url: sqliteUrl(file) } } });
            const repository = new PrismaCosmosRepository({ prisma, dataRoot: dir });
            const second = new PrismaCosmosRepository({ prisma: other, dataRoot: dir });
            const withoutForeignKeys: WithoutForeignKeysRunner = async (fn) => {
                // Pin to one SQLite connection so PRAGMA foreign_keys = OFF applies to the mutation instead of another pooled connection.
                const single = new PrismaClient({ datasources: { db: { url: `${sqliteUrl(file)}?connection_limit=1` } } });
                try {
                    await single.$executeRawUnsafe("PRAGMA foreign_keys = OFF");
                    await fn(single);
                } finally {
                    await single.$executeRawUnsafe("PRAGMA foreign_keys = ON").catch(() => undefined);
                    await single.$disconnect();
                }
            };
            try {
                await prisma.story.createMany({ data: [{ id: "story", kind: "document" }, { id: "other", kind: "document" }] });
                await body(repository, prisma, second, withoutForeignKeys);
            } finally {
                vi.restoreAllMocks();
                await Promise.all([prisma.$disconnect(), other.$disconnect()]);
            }
        },
    };
}

export const projection: InputProjection = {
    storyRevisionId: "story-revision", omittedSourceCount: 0,
    sources: [{ entryId: "entry", entryRevisionId: "entry-revision", representationVersion: 1, blockIds: ["b1"],
        includedCharacterCount: 12, truncated: false, omitted: false, reason: null }],
};

export function withOmittedSources(): InputProjection {
    return { ...projection, omittedSourceCount: 2, sources: [...projection.sources,
        { entryId: "omitted-null", entryRevisionId: "missing-null", representationVersion: null, blockIds: [],
            includedCharacterCount: 0, omitted: true, truncated: false, reason: "unavailable" },
        { entryId: "omitted-version", entryRevisionId: "missing-version", representationVersion: 3, blockIds: [],
            includedCharacterCount: 0, omitted: true, truncated: false, reason: "budget" },
    ] };
}

export function enqueue(key: string = randomUUID(), storyId = "story", input: InputProjection = projection): EnqueueStoryDeepReadInput {
    return {
        storyId, runId: randomUUID(), idempotencyKey: key,
        requestHash: createHash("sha256").update(canonicalJson({ storyId, modelId: null })).digest("hex"),
        definition: { key: "cosmos.story-deep-read", version: "1", manifestHash: "sha256:deep-read" },
        inputSnapshot: { kind: "story-deep-read", storyId, resolvedModelId: "frozen-model", input,
            messages: [{ role: "user", content: "private-source-body-once" }],
            budget: { maxDurationMs: 60_000, maxToolCalls: 0, maxOutputTokens: 6000 } },
        productRun: { kind: "story-deep-read", storyId },
    };
}

export async function fence(prisma: PrismaClient, runId: string): Promise<HostActionExecutionFence> {
    const expiry = new Date(Date.now() + 600_000);
    await prisma.workflowRun.update({ where: { id: runId }, data: { status: "running", kernelRevision: 2,
        runLeaseOwner: "host", runLeaseToken: "run-token", runLeaseExpiresAt: expiry } });
    const activity = { key: "publish", path: "root", seq: 1, kind: "action" as const, fingerprint: "sha256:publish" };
    const job = await prisma.job.create({ data: { workflowRunId: runId, kind: "workflow-activity", status: "leased",
        workflowKernelRevision: 2, attempts: 1, leaseOwner: "host", leaseToken: "job-token", leaseExpiresAt: expiry,
        idempotencyKey: `${runId}:publish`, payloadJson: JSON.stringify({ activity }) } });
    return { workflowRunId: runId, jobId: job.id, activity, kernelRevision: 2, attempt: 1, runLeaseToken: "run-token", jobLeaseToken: "job-token" };
}

export function publish(fenceInput: HostActionExecutionFence, headline = "Report"): PublishStoryDeepReadRevisionInput {
    return { workflowRunId: fenceInput.workflowRunId, fence: fenceInput, headline,
        sections: [{ id: "s1", heading: "Facts", kind: "fact", blocks: [{ id: "s1-b1", type: "paragraph", data: { inlines: [{ type: "text", text: "Report body" }] } }],
            evidence: [{ entryId: "entry", entryRevisionId: "entry-revision", representationVersion: 1, blockId: "b1" }] }],
        producerVersion: "story-deep-read@1", provider: "fake", model: "fixture",
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 }, cost: { input: 0, output: 0, total: 0, currency: "USD" } };
}
