import type { PrismaClient } from "@prisma/client";
import { StoryUserStateMigrationConflictError } from "../../../shared/primitives/index.js";
import { requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import type {
    LoadedStoryUserState,
    StoryOrganizationMigrationCounts,
    StoryOrganizationWriterPort,
} from "../ports/organize.port.js";

export class PrismaStoryOrganizationWriter implements StoryOrganizationWriterPort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly domainEvents: DomainEventWriterPort,
    ) {}

    async reassignStoryOrganizationForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        const obsoleteCollectionItems = await db.collectionItem.findMany({
            where: { storyId: input.obsoleteStoryId },
        });
        for (const item of obsoleteCollectionItems) {
            const existing = await db.collectionItem.findUnique({
                where: {
                    collectionId_storyId: {
                        collectionId: item.collectionId,
                        storyId: input.canonicalStoryId,
                    },
                },
            });
            if (!existing) {
                await db.collectionItem.update({
                    where: { id: item.id },
                    data: { storyId: input.canonicalStoryId },
                });
            } else {
                await db.collectionItem.delete({ where: { id: item.id } });
                await this.domainEvents.append(tx, {
                    type: "collection.item_merged.v1",
                    aggregateType: "Collection",
                    aggregateId: item.collectionId,
                    payload: {
                        collectionId: item.collectionId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        canonicalStoryId: input.canonicalStoryId,
                        actor: input.actor,
                        reason: input.reason,
                    },
                });
            }
        }

        const obsoleteFavorites = await db.favorite.findMany({
            where: { targetType: "story", targetId: input.obsoleteStoryId },
        });
        for (const favorite of obsoleteFavorites) {
            const existing = await db.favorite.findUnique({
                where: {
                    targetType_targetId: {
                        targetType: "story",
                        targetId: input.canonicalStoryId,
                    },
                },
            });
            if (!existing) {
                await db.favorite.update({
                    where: { id: favorite.id },
                    data: { targetId: input.canonicalStoryId },
                });
            } else {
                await db.favorite.delete({ where: { id: favorite.id } });
                await this.domainEvents.append(tx, {
                    type: "favorite.merged.v1",
                    aggregateType: "Story",
                    aggregateId: input.canonicalStoryId,
                    payload: {
                        targetType: "story",
                        obsoleteStoryId: input.obsoleteStoryId,
                        canonicalStoryId: input.canonicalStoryId,
                        actor: input.actor,
                        reason: input.reason,
                    },
                });
            }
        }

        const obsoleteStoryLabels = await db.labelAssignment.findMany({
            where: { targetType: "story", targetId: input.obsoleteStoryId },
        });
        for (const assignment of obsoleteStoryLabels) {
            const existing = await db.labelAssignment.findUnique({
                where: {
                    labelId_targetType_targetId: {
                        labelId: assignment.labelId,
                        targetType: "story",
                        targetId: input.canonicalStoryId,
                    },
                },
            });
            if (!existing) {
                await db.labelAssignment.update({
                    where: { id: assignment.id },
                    data: { targetId: input.canonicalStoryId },
                });
            } else {
                await db.labelAssignment.delete({ where: { id: assignment.id } });
                await this.domainEvents.append(tx, {
                    type: "label.assignment_merged.v1",
                    aggregateType: "Label",
                    aggregateId: assignment.labelId,
                    payload: {
                        labelId: assignment.labelId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        canonicalStoryId: input.canonicalStoryId,
                        actor: input.actor,
                        reason: input.reason,
                    },
                });
            }
        }

        const obsoleteStoryAnnotations = await db.annotation.findMany({
            where: { targetType: "story", targetId: input.obsoleteStoryId },
        });
        for (const annotation of obsoleteStoryAnnotations) {
            await db.annotation.update({
                where: { id: annotation.id },
                data: { targetId: input.canonicalStoryId },
            });
        }

        const obsoleteReadState = await db.storyReadState.findUnique({
            where: { storyId: input.obsoleteStoryId },
        });
        if (obsoleteReadState) {
            const canonicalReadState = await db.storyReadState.findUnique({
                where: { storyId: input.canonicalStoryId },
            });
            if (!canonicalReadState) {
                await db.storyReadState.update({
                    where: { id: obsoleteReadState.id },
                    data: { storyId: input.canonicalStoryId },
                });
                await this.domainEvents.append(tx, {
                    type: "read_state.merged.v1",
                    aggregateType: "Story",
                    aggregateId: input.canonicalStoryId,
                    payload: {
                        canonicalStoryId: input.canonicalStoryId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        mode: "moved",
                        lastSeenRevisionId: obsoleteReadState.lastSeenRevisionId,
                    },
                });
            } else {
                await db.storyReadState.delete({ where: { id: obsoleteReadState.id } });
                await this.domainEvents.append(tx, {
                    type: "read_state.merged.v1",
                    aggregateType: "Story",
                    aggregateId: input.canonicalStoryId,
                    payload: {
                        canonicalStoryId: input.canonicalStoryId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        mode: "deduped",
                        lastSeenRevisionId: canonicalReadState.lastSeenRevisionId,
                    },
                });
            }
        }
    }

    async loadStoryUserStateForMigration(
        sourceStoryId: string,
        selection: {
            favorite: boolean;
            readState?: boolean;
            labelIds: readonly string[];
            collectionIds: readonly string[];
            annotationIds: readonly string[];
        },
    ): Promise<LoadedStoryUserState> {
        const sourceFavorite = selection.favorite
            ? await this.prisma.favorite.findUnique({
                where: { targetType_targetId: { targetType: "story", targetId: sourceStoryId } },
                select: { id: true },
            })
            : null;
        if (selection.favorite && !sourceFavorite) {
            throw new StoryUserStateMigrationConflictError(`Story has no favorite to migrate: ${sourceStoryId}`);
        }
        const sourceReadState = selection.readState === true
            ? await this.prisma.storyReadState.findUnique({
                where: { storyId: sourceStoryId },
                select: { id: true },
            })
            : null;
        if (selection.readState === true && !sourceReadState) {
            throw new StoryUserStateMigrationConflictError(`Story has no read state to migrate: ${sourceStoryId}`);
        }
        const sourceLabelAssignments = await this.prisma.labelAssignment.findMany({
            where: {
                labelId: { in: [...selection.labelIds] },
                targetType: "story",
                targetId: sourceStoryId,
            },
            select: { id: true, labelId: true },
        });
        if (sourceLabelAssignments.length !== selection.labelIds.length) {
            throw new StoryUserStateMigrationConflictError(`A label is not on the source Story: ${sourceStoryId}`);
        }
        const sourceCollectionItems = await this.prisma.collectionItem.findMany({
            where: { collectionId: { in: [...selection.collectionIds] }, storyId: sourceStoryId },
            select: { id: true, collectionId: true },
        });
        if (sourceCollectionItems.length !== selection.collectionIds.length) {
            throw new StoryUserStateMigrationConflictError(`A collection membership is not on the source Story: ${sourceStoryId}`);
        }
        const sourceAnnotationIds = (
            await this.prisma.annotation.findMany({
                where: {
                    id: { in: [...selection.annotationIds] },
                    targetType: "story",
                    targetId: sourceStoryId,
                },
                select: { id: true },
            })
        ).map((annotation) => annotation.id);
        if (sourceAnnotationIds.length !== selection.annotationIds.length) {
            throw new StoryUserStateMigrationConflictError(`An annotation is not on the source Story: ${sourceStoryId}`);
        }
        return {
            sourceFavoriteId: sourceFavorite?.id ?? null,
            sourceReadStateId: sourceReadState?.id ?? null,
            sourceLabelAssignments,
            sourceCollectionItems,
            sourceAnnotationIds,
        };
    }

    async migrateStoryOrganizationState(
        tx: TransactionContext,
        input: {
            loaded: LoadedStoryUserState;
            targetStoryId: string;
        },
    ): Promise<StoryOrganizationMigrationCounts> {
        const db = requirePrismaTx(tx);
        const counts: StoryOrganizationMigrationCounts = {
            favorite: { moved: 0, deduped: 0 },
            readState: { moved: 0, deduped: 0 },
            labelAssignments: { moved: 0, deduped: 0 },
            collectionItems: { moved: 0, deduped: 0 },
            annotations: { moved: 0, deduped: 0 },
        };
        if (input.loaded.sourceFavoriteId) {
            const existing = await db.favorite.findUnique({
                where: { targetType_targetId: { targetType: "story", targetId: input.targetStoryId } },
                select: { id: true },
            });
            if (existing) {
                await db.favorite.delete({ where: { id: input.loaded.sourceFavoriteId } });
                counts.favorite.deduped += 1;
            } else {
                await db.favorite.update({
                    where: { id: input.loaded.sourceFavoriteId },
                    data: { targetId: input.targetStoryId },
                });
                counts.favorite.moved += 1;
            }
        }
        if (input.loaded.sourceReadStateId) {
            const existing = await db.storyReadState.findUnique({
                where: { storyId: input.targetStoryId },
                select: { id: true },
            });
            if (existing) {
                await db.storyReadState.delete({ where: { id: input.loaded.sourceReadStateId } });
                counts.readState.deduped += 1;
            } else {
                await db.storyReadState.update({
                    where: { id: input.loaded.sourceReadStateId },
                    data: { storyId: input.targetStoryId },
                });
                counts.readState.moved += 1;
            }
        }
        for (const assignment of input.loaded.sourceLabelAssignments) {
            const existing = await db.labelAssignment.findUnique({
                where: {
                    labelId_targetType_targetId: {
                        labelId: assignment.labelId,
                        targetType: "story",
                        targetId: input.targetStoryId,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                await db.labelAssignment.delete({ where: { id: assignment.id } });
                counts.labelAssignments.deduped += 1;
            } else {
                await db.labelAssignment.update({
                    where: { id: assignment.id },
                    data: { targetId: input.targetStoryId },
                });
                counts.labelAssignments.moved += 1;
            }
        }
        for (const item of input.loaded.sourceCollectionItems) {
            const existing = await db.collectionItem.findUnique({
                where: {
                    collectionId_storyId: {
                        collectionId: item.collectionId,
                        storyId: input.targetStoryId,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                await db.collectionItem.delete({ where: { id: item.id } });
                counts.collectionItems.deduped += 1;
            } else {
                await db.collectionItem.update({
                    where: { id: item.id },
                    data: { storyId: input.targetStoryId },
                });
                counts.collectionItems.moved += 1;
            }
        }
        if (input.loaded.sourceAnnotationIds.length > 0) {
            const updated = await db.annotation.updateMany({
                where: { id: { in: [...input.loaded.sourceAnnotationIds] } },
                data: { targetId: input.targetStoryId },
            });
            counts.annotations.moved += updated.count;
        }
        return counts;
    }
}
