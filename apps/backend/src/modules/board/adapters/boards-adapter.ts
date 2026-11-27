import type { BoardDetail, BoardList } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { BoardNameConflictError, BoardNotFoundError } from "../../../shared/primitives/index.js";
import { isUniqueConstraintError } from "../../../shared/storage/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import { toBoardBlock } from "./board-helpers.js";

export class PrismaBoardsAdapter {
    constructor(private readonly prisma: PrismaClient) {}

    async listBoards(): Promise<BoardList> {
        const boards = await this.prisma.board.findMany({
            orderBy: { createdAt: "asc" },
            include: { _count: { select: { sections: true } } },
        });
        return {
            items: boards.map((board) => ({
                id: board.id,
                name: board.name,
                description: board.description,
                sectionCount: board._count.sections,
                createdAt: board.createdAt.toISOString(),
                updatedAt: board.updatedAt.toISOString(),
            })),
        };
    }

    async getBoard(boardId: string): Promise<BoardDetail | null> {
        return this.loadBoardDetail(boardId);
    }

    async createBoard(input: {
        name: string;
        description?: string | null;
    }): Promise<BoardDetail> {
        const created = await this.prisma.$transaction(async (tx) => {
            const row = await tx.board.create({
                data: { name: input.name, description: input.description ?? null },
            });
            await appendDomainEventRaw(tx, {
                type: "board.created.v1",
                aggregateType: "Board",
                aggregateId: row.id,
                payload: { boardId: row.id, name: row.name },
            });
            return row;
        }).catch((error) => {
            if (isUniqueConstraintError(error)) {
                throw new BoardNameConflictError(input.name);
            }
            throw error;
        });
        return this.requireBoardDetail(created.id);
    }

    async updateBoard(input: {
        boardId: string;
        name: string;
        description?: string | null;
    }): Promise<BoardDetail> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.board.findUnique({
                where: { id: input.boardId },
                select: { id: true },
            });
            if (!existing) {
                throw new BoardNotFoundError(input.boardId);
            }
            await tx.board.update({
                where: { id: input.boardId },
                data: { name: input.name, description: input.description ?? null },
            });
            await appendDomainEventRaw(tx, {
                type: "board.updated.v1",
                aggregateType: "Board",
                aggregateId: input.boardId,
                payload: { boardId: input.boardId, name: input.name },
            });
        }).catch((error) => {
            if (isUniqueConstraintError(error)) {
                throw new BoardNameConflictError(input.name);
            }
            throw error;
        });
        return this.requireBoardDetail(input.boardId);
    }

    async deleteBoard(boardId: string): Promise<void> {
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.board.findUnique({
                where: { id: boardId },
                select: { id: true },
            });
            if (!existing) {
                throw new BoardNotFoundError(boardId);
            }
            // Cascade removes sections and blocks; content objects are not
            // referenced by FK, so nothing user-owned is deleted (ADR-0010).
            await tx.board.delete({ where: { id: boardId } });
            await appendDomainEventRaw(tx, {
                type: "board.deleted.v1",
                aggregateType: "Board",
                aggregateId: boardId,
                payload: { boardId },
            });
        });
    }

    async ensureDefaultBoard(): Promise<BoardDetail> {
        const existing = await this.prisma.board.findFirst({
            orderBy: { createdAt: "asc" },
            select: { id: true },
        });
        if (existing) {
            return this.requireBoardDetail(existing.id);
        }
        const created = await this.prisma.$transaction(async (tx) => {
            const board = await tx.board.create({
                data: {
                    name: "默认看板",
                    description: "预置看板：热点、精华、信息流",
                },
            });
            const hotSection = await tx.boardSection.create({
                data: { boardId: board.id, title: "热点", position: 0 },
            });
            await tx.boardBlock.create({
                data: { sectionId: hotSection.id, type: "spotlight", configJson: "{}", position: 0 },
            });
            const curationSection = await tx.boardSection.create({
                data: { boardId: board.id, title: "精华", position: 1 },
            });
            await tx.boardBlock.create({
                data: { sectionId: curationSection.id, type: "topic-list", configJson: "{}", position: 0 },
            });
            const feedSection = await tx.boardSection.create({
                data: { boardId: board.id, title: "信息流", position: 2 },
            });
            await tx.boardBlock.create({
                data: { sectionId: feedSection.id, type: "feed", configJson: "{}", position: 0 },
            });
            // Source health stays visible after the sidebar moved into blocks:
            // it is operational, not content, so it sits below the feed.
            await tx.boardBlock.create({
                data: { sectionId: feedSection.id, type: "source-health", configJson: "{}", position: 1 },
            });
            await appendDomainEventRaw(tx, {
                type: "board.seeded.v1",
                aggregateType: "Board",
                aggregateId: board.id,
                payload: { boardId: board.id, name: board.name },
            });
            return board;
        }).catch(async (error) => {
            // Concurrent seed: the unique board name resolves the race; fall
            // back to whichever board won.
            if (isUniqueConstraintError(error)) {
                const winner = await this.prisma.board.findFirst({
                    orderBy: { createdAt: "asc" },
                    select: { id: true },
                });
                if (winner) {
                    return winner;
                }
            }
            throw error;
        });
        return this.requireBoardDetail(created.id);
    }


    async loadBoardDetail(boardId: string): Promise<BoardDetail | null> {
        const board = await this.prisma.board.findUnique({
            where: { id: boardId },
            include: {
                sections: {
                    orderBy: { position: "asc" },
                    include: {
                        blocks: { orderBy: { position: "asc" } },
                    },
                },
            },
        });
        if (!board) {
            return null;
        }
        return {
            id: board.id,
            name: board.name,
            description: board.description,
            sections: board.sections.map((section) => ({
                id: section.id,
                boardId: section.boardId,
                title: section.title,
                position: section.position,
                blocks: section.blocks.map(toBoardBlock),
                createdAt: section.createdAt.toISOString(),
                updatedAt: section.updatedAt.toISOString(),
            })),
            createdAt: board.createdAt.toISOString(),
            updatedAt: board.updatedAt.toISOString(),
        };
    }

    async requireBoardDetail(boardId: string): Promise<BoardDetail> {
        const detail = await this.loadBoardDetail(boardId);
        if (!detail) {
            throw new BoardNotFoundError(boardId);
        }
        return detail;
    }


}
