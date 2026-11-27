import type { NormalizedIngestItem } from "@cosmos/plugin-sdk";
import { requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import { projectEntryToStory } from "../domain/story-projection.js";
import { fingerprintStoryRevision } from "../domain/story-representation.js";
import type { StoryProjectionWriterPort } from "../ports/story-projection-writer.port.js";

export class PrismaStoryProjectionAdapter implements StoryProjectionWriterPort {
    constructor(private readonly domainEvents: DomainEventWriterPort) {}

    async projectIngestedEntry(
        tx: TransactionContext,
        input: {
            entryId: string;
            revisionId: string;
            existingStoryId: string | null;
            runId: string | null;
            workflowRunId?: string;
            item: NormalizedIngestItem;
        },
    ): Promise<{ storyId: string }> {
        const db = requirePrismaTx(tx);
        const storyProjection = projectEntryToStory({
            entryId: input.entryId,
            revisionId: input.revisionId,
            title: input.item.title,
            summary: input.item.summary,
            contentKind: input.item.kind,
        });
        const storyId = input.existingStoryId ?? storyProjection.id;
        const storyWithCurrent = await db.story.findUnique({
            where: { id: storyId },
            include: { currentRevision: true },
        });
        const storyFingerprint = fingerprintStoryRevision({
            title: input.item.title,
            summary: input.item.summary,
            kind: storyProjection.kind,
            subtype: storyProjection.subtype,
        });
        const humanProtected = storyWithCurrent?.currentRevision?.producer === "human";
        const wouldWrite = (storyWithCurrent?.currentRevision?.fingerprint ?? null) !== storyFingerprint
            || storyWithCurrent?.kind !== storyProjection.kind;

        if (humanProtected) {
            if (wouldWrite) {
                await this.domainEvents.append(tx, {
                    type: "story.representation_projection_skipped.v1",
                    aggregateType: "Story",
                    aggregateId: storyId,
                    runId: input.runId,
                    workflowRunId: input.workflowRunId ?? null,
                    payload: {
                        storyId,
                        entryId: input.entryId,
                        currentRevisionId: storyWithCurrent?.currentRevision?.id ?? null,
                        reason: "human_protected",
                    },
                });
            }
        } else {
            await db.story.upsert({
                where: { id: storyId },
                create: { id: storyId, kind: storyProjection.kind },
                update: { kind: storyProjection.kind },
            });
            if (wouldWrite) {
                const latestStoryRevision = await db.storyRevision.findFirst({
                    where: { storyId },
                    orderBy: { revision: "desc" },
                    select: { revision: true },
                });
                const storyRevision = await db.storyRevision.create({
                    data: {
                        story: { connect: { id: storyId } },
                        revision: (latestStoryRevision?.revision ?? 0) + 1,
                        fingerprint: storyFingerprint,
                        producer: "system",
                        title: input.item.title,
                        summary: input.item.summary,
                    },
                });
                await db.story.update({
                    where: { id: storyId },
                    data: { currentRevisionId: storyRevision.id },
                });
            }
        }
        return { storyId };
    }
}
