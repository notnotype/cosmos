import type { StoryUserStateMigrationResult } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { StoryNotFoundError, StoryUserStateMigrationConflictError } from "../../../shared/primitives/index.js";
import type { UnitOfWork } from "../../../shared/storage/index.js";
import type { SpotlightPlacementWriterPort } from "../../board/index.js";
import type { StoryOrganizationWriterPort } from "../../organize/index.js";
import type { DomainEventWriterPort } from "../../workflow/index.js";
import type { PrismaStoryReadAdapter } from "./story-read-adapter.js";

/**
 * 跨模块事务 #82 migrateStoryUserState：通过 UnitOfWork 同事务调用 organize 与 board 写入端口。
 */
export class PrismaStoryUserStateMigrationAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly organizationWriter: StoryOrganizationWriterPort,
        private readonly spotlightWriter: SpotlightPlacementWriterPort,
        private readonly storyRead: PrismaStoryReadAdapter,
    ) {}

    async migrateStoryUserState(input: {
        sourceStoryId: string;
        targetStoryId: string;
        favorite: boolean;
        readState?: boolean;
        labelIds: readonly string[];
        collectionIds: readonly string[];
        annotationIds: readonly string[];
        spotlightPlacementIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
        basis?: string | null;
    }): Promise<StoryUserStateMigrationResult> {
        const sourceStoryId = await this.storyRead.resolveCanonicalStoryId(input.sourceStoryId);
        if (!sourceStoryId) throw new StoryNotFoundError(input.sourceStoryId);
        const targetStoryId = await this.storyRead.resolveCanonicalStoryId(input.targetStoryId);
        if (!targetStoryId) throw new StoryNotFoundError(input.targetStoryId);
        if (sourceStoryId === targetStoryId) {
            throw new StoryUserStateMigrationConflictError(`Source and target Story are the same: ${sourceStoryId}`);
        }
        const sourceFamilyShellId = await this.splitFamilyShellId(sourceStoryId);
        const targetFamilyShellId = await this.splitFamilyShellId(targetStoryId);
        if (!sourceFamilyShellId || sourceFamilyShellId !== targetFamilyShellId) {
            throw new StoryUserStateMigrationConflictError(
                `User state can only move between a split Story shell and its successors: ${sourceStoryId} -> ${targetStoryId}`,
            );
        }
        const labelIds = [...new Set(input.labelIds)];
        const collectionIds = [...new Set(input.collectionIds)];
        const annotationIds = [...new Set(input.annotationIds)];
        const spotlightPlacementIds = [...new Set(input.spotlightPlacementIds)];

        const loadedOrg = await this.organizationWriter.loadStoryUserStateForMigration(sourceStoryId, {
            favorite: input.favorite,
            readState: input.readState ?? false,
            labelIds,
            collectionIds,
            annotationIds,
        });
        const sourcePlacements = await this.spotlightWriter.loadStorySpotlightsForMigration(
            sourceStoryId,
            spotlightPlacementIds,
        );

        return this.uow.run(async (tx) => {
            const orgCounts = await this.organizationWriter.migrateStoryOrganizationState(tx, {
                loaded: loadedOrg,
                targetStoryId,
            });
            const spotlightCounts = await this.spotlightWriter.migrateStorySpotlights(tx, {
                sourcePlacements,
                targetStoryId,
            });
            const result: StoryUserStateMigrationResult = {
                sourceStoryId,
                targetStoryId,
                ...orgCounts,
                spotlightPlacements: spotlightCounts,
            };
            const touched = result.favorite.moved + result.favorite.deduped
                + orgCounts.readState.moved + orgCounts.readState.deduped
                + result.labelAssignments.moved + result.labelAssignments.deduped
                + result.collectionItems.moved + result.collectionItems.deduped
                + result.annotations.moved + result.annotations.deduped
                + result.spotlightPlacements.moved + result.spotlightPlacements.deduped;
            if (touched > 0) {
                await this.domainEvents.append(tx, {
                    type: "story.user_state_migrated.v1",
                    aggregateType: "Story",
                    aggregateId: sourceStoryId,
                    payload: {
                        sourceStoryId,
                        targetStoryId,
                        favorite: result.favorite,
                        readState: orgCounts.readState,
                        labelAssignments: result.labelAssignments,
                        collectionItems: result.collectionItems,
                        annotations: result.annotations,
                        spotlightPlacements: result.spotlightPlacements,
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                        basis: input.basis ?? null,
                    },
                });
            }
            return result;
        });
    }

    private async splitFamilyShellId(storyId: string): Promise<string | null> {
        const asShell = await this.prisma.storyReplacement.findFirst({
            where: { storyId },
            select: { storyId: true },
        });
        if (asShell) return asShell.storyId;
        const asSuccessor = await this.prisma.storyReplacement.findFirst({
            where: { successorStoryId: storyId },
            select: { storyId: true },
        });
        return asSuccessor?.storyId ?? null;
    }
}
