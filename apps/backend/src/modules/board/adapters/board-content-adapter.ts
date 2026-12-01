import type {
    BoardDetail,
    SpotlightPlacement,
    SpotlightPlacementList,
} from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    ArtifactNotFoundError,
    BoardBlockNotFoundError,
    BoardNotFoundError,
    BoardSectionNotFoundError,
    SpotlightPlacementNotFoundError,
    StoryNotFoundError,
    StoryUserStateMigrationConflictError,
    TopicNotFoundError,
    type BlockType,
    type SpotlightTargetType,
} from "../../../shared/primitives/index.js";
import { requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import { appendDomainEventRaw, type DomainEventWriterPort } from "../../workflow/index.js";
import type { BoardTargetReaderPort, SpotlightPlacementWriterPort } from "../ports/board.port.js";
import { stringifyBlockConfig, toSpotlightPlacement } from "./board-helpers.js";
import type { PrismaBoardsAdapter } from "./boards-adapter.js";

export class PrismaBoardContentAdapter implements SpotlightPlacementWriterPort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly boards: PrismaBoardsAdapter,
        private readonly targetReader: BoardTargetReaderPort,
    ) {}

    async createSection(input: {
        boardId: string;
        title: string;
        position?: number | null;
    }): Promise<BoardDetail> {
        await this.prisma.$transaction(async (tx) => {
            const board = await tx.board.findUnique({
                where: { id: input.boardId },
                select: { id: true },
            });
            if (!board) {
                throw new BoardNotFoundError(input.boardId);
            }
            const last = await tx.boardSection.aggregate({
                where: { boardId: input.boardId },
                _max: { position: true },
            });
            const position = input.position ?? (last._max.position ?? -1) + 1;
            await tx.boardSection.updateMany({
                where: { boardId: input.boardId, position: { gte: position } },
                data: { position: { increment: 1 } },
            });
            const row = await tx.boardSection.create({
                data: { boardId: input.boardId, title: input.title, position },
            });
            await appendDomainEventRaw(tx, {
                type: "board.section.created.v1",
                aggregateType: "BoardSection",
                aggregateId: row.id,
                payload: { boardId: input.boardId, sectionId: row.id, title: row.title },
            });
        });
        return this.boards.requireBoardDetail(input.boardId);
    }

    async updateSection(input: {
        sectionId: string;
        title: string;
        position?: number | null;
    }): Promise<BoardDetail> {
        const boardId = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardSection.findUnique({
                where: { id: input.sectionId },
                select: { boardId: true, position: true },
            });
            if (!existing) {
                throw new BoardSectionNotFoundError(input.sectionId);
            }
            if (input.position != null && input.position !== existing.position) {
                // Re-sequence the board in memory and write back only changed
                // rows, same shape as moveBlock.
                const sections = await tx.boardSection.findMany({
                    where: { boardId: existing.boardId },
                    orderBy: { position: "asc" },
                });
                const others = sections.filter((section) => section.id !== input.sectionId);
                const insertAt = Math.min(Math.max(input.position, 0), others.length);
                const positionById = new Map(others.map((section) => [section.id, section.position]));
                const orderedIds = others.map((section) => section.id);
                orderedIds.splice(insertAt, 0, input.sectionId);
                for (const [index, id] of orderedIds.entries()) {
                    if (id === input.sectionId) {
                        await tx.boardSection.update({
                            where: { id },
                            data: { position: index },
                        });
                        continue;
                    }
                    if (positionById.get(id) !== index) {
                        await tx.boardSection.update({
                            where: { id },
                            data: { position: index },
                        });
                    }
                }
            }
            await tx.boardSection.update({
                where: { id: input.sectionId },
                data: { title: input.title },
            });
            await appendDomainEventRaw(tx, {
                type: "board.section.updated.v1",
                aggregateType: "BoardSection",
                aggregateId: input.sectionId,
                payload: { sectionId: input.sectionId, title: input.title },
            });
            return existing.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }

    async deleteSection(sectionId: string): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardSection.findUnique({
                where: { id: sectionId },
                select: { id: true },
            });
            if (!existing) {
                throw new BoardSectionNotFoundError(sectionId);
            }
            await tx.boardSection.delete({ where: { id: sectionId } });
            await appendDomainEventRaw(tx, {
                type: "board.section.deleted.v1",
                aggregateType: "BoardSection",
                aggregateId: sectionId,
                payload: { sectionId },
            });
        });
    }

    async createBlock(input: {
        sectionId: string;
        type: BlockType;
        config: Record<string, unknown>;
        position?: number | null;
    }): Promise<BoardDetail> {
        const configJson = stringifyBlockConfig(input.type, input.config);
        const boardId = await this.prisma.$transaction(async (tx) => {
            const section = await tx.boardSection.findUnique({
                where: { id: input.sectionId },
                select: { boardId: true },
            });
            if (!section) {
                throw new BoardSectionNotFoundError(input.sectionId);
            }
            const last = await tx.boardBlock.aggregate({
                where: { sectionId: input.sectionId },
                _max: { position: true },
            });
            const position = input.position ?? (last._max.position ?? -1) + 1;
            await tx.boardBlock.updateMany({
                where: { sectionId: input.sectionId, position: { gte: position } },
                data: { position: { increment: 1 } },
            });
            const row = await tx.boardBlock.create({
                data: {
                    sectionId: input.sectionId,
                    type: input.type,
                    configJson,
                    position,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "board.block.created.v1",
                aggregateType: "BoardBlock",
                aggregateId: row.id,
                payload: {
                    sectionId: input.sectionId,
                    blockId: row.id,
                    blockType: input.type,
                },
            });
            return section.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }

    async updateBlockConfig(input: {
        blockId: string;
        config: Record<string, unknown>;
    }): Promise<BoardDetail> {
        const boardId = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardBlock.findUnique({
                where: { id: input.blockId },
                select: { type: true, section: { select: { boardId: true } } },
            });
            if (!existing) {
                throw new BoardBlockNotFoundError(input.blockId);
            }
            const configJson = stringifyBlockConfig(existing.type, input.config);
            await tx.boardBlock.update({
                where: { id: input.blockId },
                data: { configJson },
            });
            await appendDomainEventRaw(tx, {
                type: "board.block.config_updated.v1",
                aggregateType: "BoardBlock",
                aggregateId: input.blockId,
                payload: { blockId: input.blockId, blockType: existing.type },
            });
            return existing.section.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }

    async setBlockVisibility(input: {
        blockId: string;
        visible: boolean;
    }): Promise<BoardDetail> {
        const boardId = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardBlock.findUnique({
                where: { id: input.blockId },
                select: { section: { select: { boardId: true } } },
            });
            if (!existing) {
                throw new BoardBlockNotFoundError(input.blockId);
            }
            // Hidden ≠ deleted: the row stays so the block can be restored.
            await tx.boardBlock.update({
                where: { id: input.blockId },
                data: { visible: input.visible },
            });
            await appendDomainEventRaw(tx, {
                type: "board.block.visibility_updated.v1",
                aggregateType: "BoardBlock",
                aggregateId: input.blockId,
                payload: { blockId: input.blockId, visible: input.visible },
            });
            return existing.section.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }

    async duplicateBlock(blockId: string): Promise<BoardDetail> {
        const boardId = await this.prisma.$transaction(async (tx) => {
            const original = await tx.boardBlock.findUnique({
                where: { id: blockId },
                select: {
                    position: true,
                    sectionId: true,
                    type: true,
                    configJson: true,
                    section: { select: { boardId: true } },
                },
            });
            if (!original) {
                throw new BoardBlockNotFoundError(blockId);
            }
            // Free the slot right after the original, then copy into it.
            await tx.boardBlock.updateMany({
                where: { sectionId: original.sectionId, position: { gte: original.position + 1 } },
                data: { position: { increment: 1 } },
            });
            const row = await tx.boardBlock.create({
                data: {
                    sectionId: original.sectionId,
                    type: original.type,
                    configJson: original.configJson,
                    position: original.position + 1,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "board.block.duplicated.v1",
                aggregateType: "BoardBlock",
                aggregateId: row.id,
                payload: {
                    sourceBlockId: blockId,
                    blockId: row.id,
                    blockType: original.type,
                },
            });
            return original.section.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }

    async deleteBlock(blockId: string): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardBlock.findUnique({
                where: { id: blockId },
                select: { id: true },
            });
            if (!existing) {
                throw new BoardBlockNotFoundError(blockId);
            }
            await tx.boardBlock.delete({ where: { id: blockId } });
            await appendDomainEventRaw(tx, {
                type: "board.block.deleted.v1",
                aggregateType: "BoardBlock",
                aggregateId: blockId,
                payload: { blockId },
            });
        });
    }

    async listSpotlightPlacements(query: {
        boardId?: string | null;
    } = {}): Promise<SpotlightPlacementList> {
        const rows = await this.prisma.spotlightPlacement.findMany({
            where: query.boardId ? { boardId: query.boardId } : undefined,
            orderBy: { createdAt: "asc" },
        });
        const storyIds = rows
            .filter((row) => row.targetType === "story")
            .map((row) => row.targetId);
        const topicIds = rows
            .filter((row) => row.targetType === "topic")
            .map((row) => row.targetId);
        const artifactIds = [
            ...new Set(
                rows
                    .filter((row) => row.targetType === "artifact")
                    .map((row) => row.targetId),
            ),
        ];
        const [stories, topics, artifactMetadata] = await Promise.all([
            this.prisma.story.findMany({
                where: { id: { in: storyIds } },
                include: { currentRevision: { select: { title: true } } },
            }),
            this.prisma.topic.findMany({
                where: { id: { in: topicIds } },
                include: { currentRevision: { select: { title: true } } },
            }),
            artifactIds.length === 0
                ? Promise.resolve(new Map<string, { title: string | null; storyId: string }>())
                : this.targetReader.loadArtifactSpotlightMetadata(artifactIds),
        ]);
        const storyTitles = new Map(
            stories.map((story) => [story.id, story.currentRevision?.title ?? null]),
        );
        const topicTitles = new Map(
            topics.map((topic) => [topic.id, topic.currentRevision?.title ?? null]),
        );
        return {
            items: rows.map((row) => {
                if (row.targetType === "story") {
                    return toSpotlightPlacement(row, storyTitles.get(row.targetId) ?? null, null);
                }
                if (row.targetType === "topic") {
                    return toSpotlightPlacement(row, topicTitles.get(row.targetId) ?? null, null);
                }
                if (row.targetType === "artifact") {
                    const meta = artifactMetadata.get(row.targetId);
                    return toSpotlightPlacement(row, meta?.title ?? null, meta?.storyId ?? null);
                }
                return toSpotlightPlacement(row, null, null);
            }),
        };
    }

    async createSpotlightPlacement(input: {
        boardId: string;
        targetType: SpotlightTargetType;
        targetId: string;
        reason?: string | null;
        actor?: string | null;
    }): Promise<SpotlightPlacement> {
        let canonicalTargetId: string | null = null;
        let resolvedArtifact: { artifactId: string; storyId: string; title: string | null } | null = null;
        if (input.targetType === "story") {
            canonicalTargetId = await this.targetReader.resolveCanonicalStoryId(input.targetId);
            if (!canonicalTargetId) {
                throw new StoryNotFoundError(input.targetId);
            }
        } else if (input.targetType === "topic") {
            canonicalTargetId = await this.targetReader.resolveCanonicalTopicId(input.targetId);
            if (!canonicalTargetId) {
                throw new TopicNotFoundError(input.targetId);
            }
        } else if (input.targetType === "artifact") {
            resolvedArtifact = await this.targetReader.resolveArtifactTarget(input.targetId);
            if (!resolvedArtifact) {
                throw new ArtifactNotFoundError(input.targetId);
            }
            canonicalTargetId = resolvedArtifact.artifactId;
        } else {
            throw new Error(`Unsupported spotlight target type: ${String(input.targetType)}`);
        }
        const row = await this.prisma.$transaction(async (tx) => {
            const board = await tx.board.findUnique({
                where: { id: input.boardId },
                select: { id: true },
            });
            if (!board) {
                throw new BoardNotFoundError(input.boardId);
            }
            const existing = await tx.spotlightPlacement.findUnique({
                where: {
                    boardId_targetType_targetId: {
                        boardId: input.boardId,
                        targetType: input.targetType,
                        targetId: canonicalTargetId,
                    },
                },
            });
            // Pinning the same target on the same board is an idempotent no-op.
            if (existing) {
                return existing;
            }
            const created = await tx.spotlightPlacement.create({
                data: {
                    boardId: input.boardId,
                    targetType: input.targetType,
                    targetId: canonicalTargetId,
                    source: "manual",
                    reason: input.reason ?? null,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                },
            });
            await appendDomainEventRaw(tx, {
                type: "spotlight.placement_created.v1",
                aggregateType: "SpotlightPlacement",
                aggregateId: created.id,
                payload: {
                    placementId: created.id,
                    boardId: created.boardId,
                    targetType: created.targetType,
                    targetId: created.targetId,
                },
            });
            return created;
        });
        if (resolvedArtifact) {
            return toSpotlightPlacement(row, resolvedArtifact.title, resolvedArtifact.storyId);
        }
        const targetTitle = await this.targetReader.loadSpotlightTargetTitle(
            row.targetType,
            row.targetId,
        );
        return toSpotlightPlacement(row, targetTitle, null);
    }

    async deleteSpotlightPlacement(placementId: string): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.spotlightPlacement.findUnique({
                where: { id: placementId },
                select: { id: true },
            });
            if (!existing) {
                throw new SpotlightPlacementNotFoundError(placementId);
            }
            await tx.spotlightPlacement.delete({ where: { id: placementId } });
            await appendDomainEventRaw(tx, {
                type: "spotlight.placement_deleted.v1",
                aggregateType: "SpotlightPlacement",
                aggregateId: placementId,
                payload: { placementId },
            });
        });
    }


    async moveBlock(input: {
        blockId: string;
        sectionId?: string | null;
        position: number;
    }): Promise<BoardDetail> {
        const boardId = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.boardBlock.findUnique({
                where: { id: input.blockId },
                select: { sectionId: true, section: { select: { boardId: true } } },
            });
            if (!existing) {
                throw new BoardBlockNotFoundError(input.blockId);
            }
            const targetSectionId = input.sectionId ?? existing.sectionId;
            if (input.sectionId != null && input.sectionId !== existing.sectionId) {
                const targetSection = await tx.boardSection.findUnique({
                    where: { id: input.sectionId },
                    select: { id: true },
                });
                if (!targetSection) {
                    throw new BoardSectionNotFoundError(input.sectionId);
                }
            }
            // Re-sequence the target section in memory (boards are small) and
            // write back only changed positions.
            const targetBlocks = await tx.boardBlock.findMany({
                where: { sectionId: targetSectionId },
                orderBy: { position: "asc" },
            });
            const others = targetBlocks.filter((block) => block.id !== input.blockId);
            const insertAt = Math.min(Math.max(input.position, 0), others.length);
            const positionById = new Map(others.map((block) => [block.id, block.position]));
            const orderedIds = others.map((block) => block.id);
            orderedIds.splice(insertAt, 0, input.blockId);
            for (const [index, id] of orderedIds.entries()) {
                if (id === input.blockId) {
                    await tx.boardBlock.update({
                        where: { id },
                        data: { sectionId: targetSectionId, position: index },
                    });
                    continue;
                }
                if (positionById.get(id) !== index) {
                    await tx.boardBlock.update({
                        where: { id },
                        data: { position: index },
                    });
                }
            }
            if (existing.sectionId !== targetSectionId) {
                const remaining = await tx.boardBlock.findMany({
                    where: { sectionId: existing.sectionId },
                    orderBy: { position: "asc" },
                });
                for (const [index, block] of remaining.entries()) {
                    if (block.position !== index) {
                        await tx.boardBlock.update({
                            where: { id: block.id },
                            data: { position: index },
                        });
                    }
                }
            }
            await appendDomainEventRaw(tx, {
                type: "board.block.moved.v1",
                aggregateType: "BoardBlock",
                aggregateId: input.blockId,
                payload: {
                    blockId: input.blockId,
                    sectionId: targetSectionId,
                    position: insertAt,
                },
            });
            return existing.section.boardId;
        });
        return this.boards.requireBoardDetail(boardId);
    }



    async reassignTargetSpotlights(
        tx: TransactionContext,
        input: {
            targetType: "story" | "topic";
            obsoleteTargetId: string;
            canonicalTargetId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        const obsoletePlacements = await db.spotlightPlacement.findMany({
            where: { targetType: input.targetType, targetId: input.obsoleteTargetId },
        });
        for (const placement of obsoletePlacements) {
            const existing = await db.spotlightPlacement.findUnique({
                where: {
                    boardId_targetType_targetId: {
                        boardId: placement.boardId,
                        targetType: input.targetType,
                        targetId: input.canonicalTargetId,
                    },
                },
            });
            if (!existing) {
                await db.spotlightPlacement.update({
                    where: { id: placement.id },
                    data: { targetId: input.canonicalTargetId },
                });
            } else {
                await db.spotlightPlacement.delete({ where: { id: placement.id } });
                const isStory = input.targetType === "story";
                await this.domainEvents.append(tx, {
                    type: "spotlight.placement_merged.v1",
                    aggregateType: isStory ? "Story" : "Topic",
                    aggregateId: input.canonicalTargetId,
                    payload: isStory
                        ? {
                            placementId: placement.id,
                            boardId: placement.boardId,
                            obsoleteStoryId: input.obsoleteTargetId,
                            canonicalStoryId: input.canonicalTargetId,
                            actor: input.actor,
                            reason: input.reason,
                        }
                        : {
                            placementId: placement.id,
                            boardId: placement.boardId,
                            obsoleteTopicId: input.obsoleteTargetId,
                            canonicalTopicId: input.canonicalTargetId,
                            actor: input.actor,
                            reason: input.reason,
                        },
                });
            }
        }
    }

    async loadStorySpotlightsForMigration(
        sourceStoryId: string,
        placementIds: readonly string[],
    ): Promise<readonly { id: string; boardId: string }[]> {
        const sourcePlacements = await this.prisma.spotlightPlacement.findMany({
            where: {
                id: { in: [...placementIds] },
                targetType: "story",
                targetId: sourceStoryId,
            },
            select: { id: true, boardId: true },
        });
        if (sourcePlacements.length !== placementIds.length) {
            throw new StoryUserStateMigrationConflictError(
                `A spotlight placement is not on the source Story: ${sourceStoryId}`,
            );
        }
        return sourcePlacements;
    }

    async migrateStorySpotlights(
        tx: TransactionContext,
        input: {
            sourcePlacements: readonly { id: string; boardId: string }[];
            targetStoryId: string;
        },
    ): Promise<{ moved: number; deduped: number }> {
        const db = requirePrismaTx(tx);
        const result = { moved: 0, deduped: 0 };
        for (const placement of input.sourcePlacements) {
            const existing = await db.spotlightPlacement.findUnique({
                where: {
                    boardId_targetType_targetId: {
                        boardId: placement.boardId,
                        targetType: "story",
                        targetId: input.targetStoryId,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                await db.spotlightPlacement.delete({ where: { id: placement.id } });
                result.deduped += 1;
            } else {
                await db.spotlightPlacement.update({
                    where: { id: placement.id },
                    data: { targetId: input.targetStoryId },
                });
                result.moved += 1;
            }
        }
        return result;
    }
}
