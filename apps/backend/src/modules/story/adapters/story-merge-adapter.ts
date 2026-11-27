import type { StoryDetail } from "@cosmos/api-views";
import { StoryMergeConflictError, StoryNotFoundError } from "../../../shared/primitives/index.js";
import { requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { SpotlightPlacementWriterPort } from "../../board/index.js";
import type { EntryStoryAssignmentWriterPort } from "../../content/index.js";
import type { StoryEntityLinkWriterPort } from "../../entities/index.js";
import type { StoryOrganizationWriterPort } from "../../organize/index.js";
import type { TopicStoryMembershipWriterPort } from "../../topics/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import type { PrismaStoryReadAdapter } from "./story-read-adapter.js";

/**
 * 跨模块事务 #81 mergeStories：由 story 用例持有单一 UnitOfWork 事务，
 * 依次调用 content / topics / entities / organize / board / workflow 六个模块的公开事务端口。
 */
export class PrismaStoryMergeAdapter {
    constructor(
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly entryStoryWriter: EntryStoryAssignmentWriterPort,
        private readonly topicMembershipWriter: TopicStoryMembershipWriterPort,
        private readonly storyEntityWriter: StoryEntityLinkWriterPort,
        private readonly organizationWriter: StoryOrganizationWriterPort,
        private readonly spotlightWriter: SpotlightPlacementWriterPort,
        private readonly storyRead: PrismaStoryReadAdapter,
    ) {}

    async mergeStories(input: {
        canonicalStoryId: string;
        obsoleteStoryIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const canonicalStoryId = await this.storyRead.resolveCanonicalStoryId(input.canonicalStoryId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.canonicalStoryId);
        }
        const obsoleteStoryIds = [...new Set(input.obsoleteStoryIds)];
        if (obsoleteStoryIds.includes(canonicalStoryId)) {
            throw new StoryMergeConflictError(`Cannot merge Story into itself: ${canonicalStoryId}`);
        }
        if (await this.storyRead.isStoryShell(canonicalStoryId)) {
            throw new StoryMergeConflictError(`Cannot merge into a split Story shell: ${canonicalStoryId}`);
        }
        for (const obsoleteStoryId of obsoleteStoryIds) {
            const resolvedObsolete = await this.storyRead.resolveCanonicalStoryId(obsoleteStoryId);
            if (!resolvedObsolete) {
                throw new StoryNotFoundError(obsoleteStoryId);
            }
            if (resolvedObsolete !== obsoleteStoryId) {
                throw new StoryMergeConflictError(`Story is already merged: ${obsoleteStoryId}`);
            }
            if (await this.storyRead.isStoryShell(obsoleteStoryId)) {
                throw new StoryMergeConflictError(`Cannot merge a split Story shell: ${obsoleteStoryId}`);
            }
        }
        await this.uow.run(async (tx) => {
            const db = requirePrismaTx(tx);
            for (const obsoleteStoryId of obsoleteStoryIds) {
                await this.entryStoryWriter.reassignEntriesByStory(tx, obsoleteStoryId, canonicalStoryId);
                const obsoleteEntryLinks = await db.entryStoryLink.findMany({
                    where: { storyId: obsoleteStoryId },
                });
                for (const link of obsoleteEntryLinks) {
                    const existing = await db.entryStoryLink.findUnique({
                        where: {
                            entryId_storyId: {
                                entryId: link.entryId,
                                storyId: canonicalStoryId,
                            },
                        },
                    });
                    if (!existing) {
                        await db.entryStoryLink.update({
                            where: { id: link.id },
                            data: { storyId: canonicalStoryId },
                        });
                    } else {
                        await db.entryStoryLink.delete({ where: { id: link.id } });
                        await this.domainEvents.append(tx, {
                            type: "entry_story.merged.v1",
                            aggregateType: "Entry",
                            aggregateId: link.entryId,
                            payload: {
                                entryId: link.entryId,
                                obsoleteStoryId,
                                canonicalStoryId,
                                actor: input.actor ?? null,
                                reason: input.reason ?? null,
                            },
                        });
                    }
                }
                await db.entryStoryLink.deleteMany({
                    where: {
                        storyId: canonicalStoryId,
                        entry: { storyId: canonicalStoryId },
                    },
                });
                const sharedInput = {
                    obsoleteStoryId,
                    canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                };
                await this.topicMembershipWriter.reassignStoryMembershipsForMerge(tx, sharedInput);
                await this.storyEntityWriter.reassignStoryEntitiesForMerge(tx, sharedInput);
                await this.organizationWriter.reassignStoryOrganizationForMerge(tx, sharedInput);
                await this.spotlightWriter.reassignTargetSpotlights(tx, {
                    targetType: "story",
                    obsoleteTargetId: obsoleteStoryId,
                    canonicalTargetId: canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                });
                await db.storyAlias.create({
                    data: { id: obsoleteStoryId, canonicalStoryId },
                });
                await this.domainEvents.append(tx, {
                    type: "story.merged.v1",
                    aggregateType: "Story",
                    aggregateId: canonicalStoryId,
                    payload: {
                        obsoleteStoryId,
                        canonicalStoryId,
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                    },
                });
            }
        });
        return this.storyRead.story(canonicalStoryId);
    }
}
