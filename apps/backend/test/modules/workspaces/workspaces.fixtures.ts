import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { canonicalJson } from "@notnotype/nb-workflow";
import type { WorkspaceCustomPage, WorkspaceInputProjection, WorkspaceKind } from "@cosmos/api-views";
import type { HostActionExecutionFence } from "../../../src/modules/workflow/index.js";
import { deploySchema, sqliteUrl } from "../../../src/shared/storage/schema-template.js";
import {
    PrismaWorkspaceSynthesisAdapter,
    PrismaWorkspacesAdapter,
    createWorkspaceBindingTargetResolver,
    type EnqueueWorkspaceSynthesisInput,
    type PublishWorkspaceRevisionInput,
} from "../../../src/modules/workspaces/index.js";
import { PrismaSearchAdapter } from "../../../src/modules/content/index.js";
import { PrismaStoryReadAdapter } from "../../../src/modules/story/index.js";
import { PrismaTopicsAdapter } from "../../../src/modules/topics/index.js";
import { PrismaDomainEventWriter } from "../../../src/modules/workflow/index.js";
import { PrismaUnitOfWork } from "../../../src/shared/storage/index.js";

export interface WorkspaceTestHarness {
    setup(): Promise<void>;
    teardown(): Promise<void>;
    database(
        body: (ctx: {
            prisma: PrismaClient;
            secondPrisma: PrismaClient;
            adapter: PrismaWorkspacesAdapter;
            synthesis: PrismaWorkspaceSynthesisAdapter;
            secondSynthesis: PrismaWorkspaceSynthesisAdapter;
        }) => Promise<void>,
    ): Promise<void>;
}

function makeWorkspaceAdapter(prisma: PrismaClient): PrismaWorkspacesAdapter {
    const storyRead = new PrismaStoryReadAdapter(prisma);
    const domainEvents = new PrismaDomainEventWriter();
    const uow = new PrismaUnitOfWork(prisma);
    const topics = new PrismaTopicsAdapter(
        prisma,
        uow,
        domainEvents,
        {
            reassignTargetSpotlights: async () => undefined,
            loadStorySpotlightsForMigration: async () => [],
            migrateStorySpotlights: async () => ({ moved: 0, deduped: 0 }),
        },
        { resolveCanonicalStoryId: (id) => storyRead.resolveCanonicalStoryId(id) },
    );
    const contentSearch = new PrismaSearchAdapter(prisma);
    const resolver = createWorkspaceBindingTargetResolver({
        prisma,
        storyRead,
        topics,
        contentSearch,
    });
    return new PrismaWorkspacesAdapter(prisma, resolver);
}

export function createWorkspaceTestHarness(prefix = "workspace-v1-"): WorkspaceTestHarness {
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
            const secondPrisma = new PrismaClient({ datasources: { db: { url: sqliteUrl(file) } } });
            const adapter = makeWorkspaceAdapter(prisma);
            const synthesis = new PrismaWorkspaceSynthesisAdapter(prisma);
            const secondSynthesis = new PrismaWorkspaceSynthesisAdapter(secondPrisma);
            try {
                await body({ prisma, secondPrisma, adapter, synthesis, secondSynthesis });
            } finally {
                vi.restoreAllMocks();
                await Promise.all([prisma.$disconnect(), secondPrisma.$disconnect()]);
            }
        },
    };
}

export async function seedStoryWithRevision(
    prisma: PrismaClient,
    options: { storyId: string; revisionId: string; title: string; updatedAt?: Date },
): Promise<void> {
    await prisma.story.create({
        data: {
            id: options.storyId,
            kind: "document",
            updatedAt: options.updatedAt ?? new Date("2026-12-01T00:00:00.000Z"),
        },
    });
    await prisma.storyRevision.create({
        data: {
            id: options.revisionId,
            storyId: options.storyId,
            revision: 1,
            title: options.title,
        },
    });
    await prisma.story.update({
        where: { id: options.storyId },
        data: { currentRevisionId: options.revisionId },
    });
}

export async function seedTopicWithStory(
    prisma: PrismaClient,
    options: { topicId: string; title: string; storyId: string; tombstone?: boolean },
): Promise<void> {
    await prisma.topic.create({ data: { id: options.topicId } });
    const rev = await prisma.topicRevision.create({
        data: { topicId: options.topicId, revision: 1, title: options.title, purpose: "Track" },
    });
    await prisma.topic.update({ where: { id: options.topicId }, data: { currentRevisionId: rev.id } });
    const membership = await prisma.topicMembership.create({
        data: { topicId: options.topicId, storyId: options.storyId },
    });
    const memberRev = await prisma.topicMembershipRevision.create({
        data: {
            membershipId: membership.id,
            revision: 1,
            role: "supporting",
            tombstone: options.tombstone ?? false,
        },
    });
    await prisma.topicMembership.update({
        where: { id: membership.id },
        data: { currentRevisionId: memberRev.id },
    });
}

export const defaultProjection: WorkspaceInputProjection = {
    bindings: [{ targetType: "story", targetId: "story-1", isPrimaryAnchor: true }],
    stories: [{ storyId: "story-1", storyRevisionId: "story-rev-1", title: "Story One" }],
    sources: [
        {
            storyId: "story-1",
            storyRevisionId: "story-rev-1",
            entryId: "entry-1",
            entryRevisionId: "entry-rev-1",
            representationVersion: 1,
            blockIds: ["b1"],
            includedCharacterCount: 24,
            truncated: false,
            omitted: false,
            reason: null,
        },
    ],
    omittedStoryCount: 0,
    omittedSourceCount: 0,
};

export function enqueueInput(
    workspaceId: string,
    key: string = randomUUID(),
    projection: WorkspaceInputProjection = defaultProjection,
    workspaceKind: WorkspaceKind = "dossier",
): EnqueueWorkspaceSynthesisInput {
    return {
        workspaceId,
        runId: randomUUID(),
        idempotencyKey: key,
        requestHash: createHash("sha256")
            .update(canonicalJson({ workspaceId, modelId: null }))
            .digest("hex"),
        definition: {
            key: "cosmos.workspace-synthesis",
            version: "1",
            manifestHash: "builtin:cosmos.workspace-synthesis@1",
        },
        inputSnapshot: {
            kind: "workspace-synthesis",
            workspaceId,
            workspaceKind,
            resolvedModelId: "frozen-model",
            input: projection,
            messages: [{ role: "user", content: "private-source-body-once" }],
            budget: {
                maxDurationMs: 60_000,
                maxToolCalls: 0,
                maxOutputTokens: workspaceKind === "custom" ? 12000 : 6000,
            },
        },
        productRun: { workspaceId, status: "queued" },
    };
}

export async function createLeaseFence(prisma: PrismaClient, runId: string): Promise<HostActionExecutionFence> {
    const expiry = new Date(Date.now() + 600_000);
    await prisma.workflowRun.update({
        where: { id: runId },
        data: {
            status: "running",
            kernelRevision: 2,
            runLeaseOwner: "host",
            runLeaseToken: "run-token",
            runLeaseExpiresAt: expiry,
        },
    });
    const activity = {
        key: "workspace.synthesis.publish",
        path: "root",
        seq: 1,
        kind: "action" as const,
        fingerprint: "sha256:publish",
    };
    const job = await prisma.job.create({
        data: {
            workflowRunId: runId,
            kind: "workflow-activity",
            status: "leased",
            workflowKernelRevision: 2,
            attempts: 1,
            leaseOwner: "host",
            leaseToken: "job-token",
            leaseExpiresAt: expiry,
            idempotencyKey: `${runId}:publish`,
            payloadJson: JSON.stringify({ activity }),
        },
    });
    return {
        workflowRunId: runId,
        jobId: job.id,
        activity,
        kernelRevision: 2,
        attempt: 1,
        runLeaseToken: "run-token",
        jobLeaseToken: "job-token",
    };
}

export function publishInput(
    fence: HostActionExecutionFence,
    headline = "Workspace Report",
): PublishWorkspaceRevisionInput {
    return {
        workflowRunId: fence.workflowRunId,
        fence,
        headline,
        sections: [
            {
                id: "s1",
                heading: "Key Facts",
                kind: "fact",
                blocks: [
                    {
                        id: "s1-b1",
                        type: "paragraph",
                        data: { inlines: [{ type: "text", text: "Verified summary" }] },
                    },
                ],
                evidence: [
                    {
                        entryId: "entry-1",
                        entryRevisionId: "entry-rev-1",
                        representationVersion: 1,
                        blockId: "b1",
                    },
                ],
            },
        ],
        producerVersion: "workspace-synthesis@1",
        provider: "synthetic",
        model: "synthetic-model",
        usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        cost: { input: 0, output: 0, total: 0, currency: "USD" },
    };
}

export function customPublishInput(
    fence: HostActionExecutionFence,
    headline = "Custom Interactive Workspace",
    html = "<!DOCTYPE html><html><head><style>body{color:#111;}</style></head><body><main id=\"app\"><h1>Custom</h1><script>window.__ok=true;</script></main></body></html>",
): PublishWorkspaceRevisionInput {
    const customPage: WorkspaceCustomPage = {
        summary: "Interactive summary over cited sources.",
        html,
        htmlSha256: createHash("sha256").update(html, "utf8").digest("hex"),
        byteSize: Buffer.byteLength(html, "utf8"),
        evidence: [
            {
                entryId: "entry-1",
                entryRevisionId: "entry-rev-1",
                representationVersion: 1,
                blockId: "b1",
            },
        ],
    };
    return {
        workflowRunId: fence.workflowRunId,
        fence,
        renderMode: "custom_html",
        headline,
        customPage,
        producerVersion: "workspace-synthesis@1",
        provider: "synthetic",
        model: "synthetic-model",
        usage: { inputTokens: 15, outputTokens: 45, totalTokens: 60 },
        cost: { input: 0, output: 0, total: 0, currency: "USD" },
    };
}
