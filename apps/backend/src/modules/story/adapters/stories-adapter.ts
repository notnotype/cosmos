import { randomUUID } from "node:crypto";
import type { StoryDetail } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    StoryNotFoundError,
    StoryRevisionConflictError,
    StorySplitConflictError,
} from "../../../shared/primitives/index.js";
import { requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { EntryStoryAssignmentWriterPort } from "../../content/index.js";
import type { StoryEntityLinkWriterPort } from "../../entities/index.js";
import type { TopicStoryMembershipWriterPort } from "../../topics/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import { assertStorySubtype } from "../domain/assert-story-subtype.js";
import { fingerprintStoryRevision, normalizeStoryRepresentation, type StoryKeyFact, type StoryTimeRange } from "../domain/story-representation.js";
import { listStorySubtypes as listRegisteredStorySubtypes, type StoryKind, type StorySubtypeRegistration } from "../domain/story-subtypes.js";
import type { PrismaStoryReadAdapter } from "./story-read-adapter.js";
import { writeStoryRevision } from "./story-revision-command.js";

function serializeTimeRange(value: StoryTimeRange | null): string | null {
    return value ? JSON.stringify(value) : null;
}

function serializeKeyFacts(value: readonly StoryKeyFact[]): string | null {
    return value.length > 0 ? JSON.stringify(value) : null;
}

export class PrismaStoriesAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly entryStoryWriter: EntryStoryAssignmentWriterPort,
        private readonly storyEntityWriter: StoryEntityLinkWriterPort,
        private readonly topicMembershipWriter: TopicStoryMembershipWriterPort,
        private readonly storyRead: PrismaStoryReadAdapter,
    ) {}

    async moveEntryToStory(input: {
        entryId: string;
        storyId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const canonicalStoryId = await this.storyRead.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        const entry = await this.prisma.entry.findUnique({
            where: { id: input.entryId },
            select: { id: true, storyId: true },
        });
        if (!entry) {
            return null;
        }
        if (entry.storyId === canonicalStoryId) {
            return this.storyRead.story(canonicalStoryId);
        }
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            await this.entryStoryWriter.assignEntryToStory(tx, entry.id, canonicalStoryId);
            const removedLinks = await db.entryStoryLink.deleteMany({
                where: { entryId: entry.id, storyId: canonicalStoryId },
            });
            if (removedLinks.count > 0) {
                await this.domainEvents.append(tx, {
                    type: "entry.story_unlinked.v1",
                    aggregateType: "Entry",
                    aggregateId: entry.id,
                    payload: {
                        entryId: entry.id,
                        storyId: canonicalStoryId,
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                        cause: "primary_story_changed",
                    },
                });
            }
            await this.domainEvents.append(tx, {
                type: "story.entry_moved.v1",
                aggregateType: "Story",
                aggregateId: canonicalStoryId,
                payload: {
                    entryId: entry.id,
                    fromStoryId: entry.storyId ?? null,
                    toStoryId: canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.storyRead.story(canonicalStoryId);
    }

    async updateStoryRevision(input: {
        storyId: string;
        baseRevisionId: string;
        title: string;
        summary: string | null;
        kind: "event" | "document" | "media" | "thread";
        subtype: string | null;
        timeRange?: StoryTimeRange | null;
        keyFacts?: readonly StoryKeyFact[] | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const canonicalStoryId = await this.storyRead.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        if (await this.storyRead.isStoryShell(canonicalStoryId)) {
            throw new StoryRevisionConflictError(canonicalStoryId);
        }
        await this.uow.run((tx) => writeStoryRevision(requirePrismaTx(tx), { ...input, storyId: canonicalStoryId }));
        return this.storyRead.story(canonicalStoryId);
    }

    async listStorySubtypes(input?: { kind?: StoryKind }): Promise<StorySubtypeRegistration[]> {
        return listRegisteredStorySubtypes(input);
    }

    async splitStory(input: {
        storyId: string;
        successors: readonly {
            title: string;
            summary: string | null;
            kind: "event" | "document" | "media" | "thread";
            subtype: string | null;
            entryIds: readonly string[];
            evidenceEntryIds: readonly string[];
            entityIds: readonly string[];
            topicIds: readonly string[];
            timeRange?: StoryTimeRange | null;
            keyFacts?: readonly StoryKeyFact[] | null;
        }[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const shellStoryId = await this.storyRead.resolveCanonicalStoryId(input.storyId);
        if (!shellStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        if (input.successors.length < 2) {
            throw new StorySplitConflictError("A Story split needs at least two successors.");
        }
        const shell = await this.prisma.story.findUnique({
            where: { id: shellStoryId },
            include: {
                currentRevision: { select: { id: true } },
                entries: { select: { id: true } },
                entryLinks: { select: { entryId: true } },
                storyEntities: { select: { entityId: true } },
                topicMemberships: {
                    select: {
                        topicId: true,
                        currentRevision: { select: { tombstone: true } },
                    },
                },
                successors: { select: { id: true } },
            },
        });
        if (!shell || !shell.currentRevision) {
            throw new StoryNotFoundError(input.storyId);
        }
        if (shell.successors.length > 0) {
            throw new StorySplitConflictError(`Story is already split: ${shellStoryId}`);
        }
        const memberEntryIds = new Set(shell.entries.map((entry) => entry.id));
        if (memberEntryIds.size === 0) {
            throw new StorySplitConflictError(`Story has no current members to split: ${shellStoryId}`);
        }
        const linkedEntryIds = new Set(shell.entryLinks.map((link) => link.entryId));
        const linkedEntityIds = new Set(shell.storyEntities.map((link) => link.entityId));
        const memberTopicIds = new Set(
            shell.topicMemberships
                .filter((membership) => membership.currentRevision?.tombstone === false)
                .map((membership) => membership.topicId),
        );
        const claimedEntryIds = new Set<string>();
        const claimedEvidenceEntryIds = new Set<string>();
        const claimedEntityIds = new Set<string>();
        const claimedTopicIds = new Set<string>();
        for (const successor of input.successors) {
            assertStorySubtype(successor.kind, successor.subtype);
            const successorEntryIds = new Set(successor.entryIds);
            for (const entryId of successorEntryIds) {
                if (!memberEntryIds.has(entryId)) {
                    throw new StorySplitConflictError(
                        `Entry is not a current member of the Story being split: ${entryId}`,
                    );
                }
                if (claimedEntryIds.has(entryId)) {
                    throw new StorySplitConflictError(
                        `Entry is assigned to more than one successor: ${entryId}`,
                    );
                }
                claimedEntryIds.add(entryId);
            }
            for (const entryId of new Set(successor.evidenceEntryIds)) {
                if (!linkedEntryIds.has(entryId)) {
                    throw new StorySplitConflictError(
                        `Entry is not linked to the Story being split: ${entryId}`,
                    );
                }
                if (claimedEvidenceEntryIds.has(entryId)) {
                    throw new StorySplitConflictError(
                        `Evidence link is assigned to more than one successor: ${entryId}`,
                    );
                }
                // A moved link must not point at its own primary Story
                // (ADR-0011 decision 3).
                if (successorEntryIds.has(entryId)) {
                    throw new StorySplitConflictError(
                        `An Entry cannot be evidence for its own primary successor Story: ${entryId}`,
                    );
                }
                claimedEvidenceEntryIds.add(entryId);
            }
            for (const entityId of new Set(successor.entityIds)) {
                if (!linkedEntityIds.has(entityId)) {
                    throw new StorySplitConflictError(
                        `Entity is not linked to the Story being split: ${entityId}`,
                    );
                }
                if (claimedEntityIds.has(entityId)) {
                    throw new StorySplitConflictError(
                        `Story↔Entity link is assigned to more than one successor: ${entityId}`,
                    );
                }
                claimedEntityIds.add(entityId);
            }
            for (const topicId of new Set(successor.topicIds)) {
                if (!memberTopicIds.has(topicId)) {
                    throw new StorySplitConflictError(
                        `Topic is not a current membership of the Story being split: ${topicId}`,
                    );
                }
                if (claimedTopicIds.has(topicId)) {
                    throw new StorySplitConflictError(
                        `Topic membership is assigned to more than one successor: ${topicId}`,
                    );
                }
                claimedTopicIds.add(topicId);
            }
        }
        const actorJson = input.actor == null ? null : JSON.stringify(input.actor);
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            const successorStoryIds: string[] = [];
            for (const successor of input.successors) {
                const successorStoryId = `story:${randomUUID()}`;
                successorStoryIds.push(successorStoryId);
                const representation = normalizeStoryRepresentation(successor);
                await db.story.create({
                    data: {
                        id: successorStoryId,
                        kind: successor.kind,
                        subtype: successor.subtype,
                    },
                });
                const revision = await db.storyRevision.create({
                    data: {
                        story: { connect: { id: successorStoryId } },
                        revision: 1,
                        fingerprint: fingerprintStoryRevision({
                            title: successor.title,
                            summary: successor.summary,
                            kind: successor.kind,
                            subtype: successor.subtype,
                            timeRange: representation.timeRange,
                            keyFacts: representation.keyFacts,
                        }),
                        producer: "human",
                        actorJson,
                        reason: input.reason ?? null,
                        title: successor.title,
                        summary: successor.summary,
                        timeRangeJson: serializeTimeRange(representation.timeRange),
                        keyFactsJson: serializeKeyFacts(representation.keyFacts),
                    },
                });
                await db.story.update({
                    where: { id: successorStoryId },
                    data: { currentRevisionId: revision.id },
                });
                await this.entryStoryWriter.reassignEntriesByIds(tx, successor.entryIds, successorStoryId);
                if (successor.evidenceEntryIds.length > 0) {
                    await db.entryStoryLink.updateMany({
                        where: {
                            storyId: shellStoryId,
                            entryId: { in: [...successor.evidenceEntryIds] },
                        },
                        data: { storyId: successorStoryId },
                    });
                }
                await this.storyEntityWriter.reassignEntitiesForSplit(tx, {
                    shellStoryId,
                    entityIds: successor.entityIds,
                    successorStoryId,
                });
                await this.topicMembershipWriter.reassignMembershipsForSplit(tx, {
                    shellStoryId,
                    topicIds: successor.topicIds,
                    successorStoryId,
                });
                await db.storyReplacement.create({
                    data: {
                        storyId: shellStoryId,
                        successorStoryId,
                        actorJson,
                        reason: input.reason ?? null,
                    },
                });
                await this.domainEvents.append(tx, {
                    type: "story.revision_created.v1",
                    aggregateType: "Story",
                    aggregateId: successorStoryId,
                    payload: {
                        storyId: successorStoryId,
                        baseRevisionId: null,
                        revision: 1,
                        cause: "split",
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                    },
                });
            }
            await this.domainEvents.append(tx, {
                type: "story.split.v1",
                aggregateType: "Story",
                aggregateId: shellStoryId,
                payload: {
                    storyId: shellStoryId,
                    successors: input.successors.map((successor, index) => ({
                        storyId: successorStoryIds[index],
                        entryIds: [...successor.entryIds],
                        evidenceEntryIds: [...successor.evidenceEntryIds],
                        entityIds: [...successor.entityIds],
                        topicIds: [...successor.topicIds],
                    })),
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.storyRead.story(shellStoryId);
    }
}
