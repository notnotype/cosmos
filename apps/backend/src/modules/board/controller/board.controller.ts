import "reflect-metadata";
import { Body, Controller, Get, Inject, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { mapDomainCommandError } from "../../../shared/http/index.js";
import type { BoardHttpPort } from "../ports/board-http.port.js";
import {
    createBlockPipe,
    createBoardPipe,
    createSectionPipe,
    moveBlockPipe,
    pinSpotlightPipe,
    setBlockVisibilityPipe,
    updateBlockConfigPipe,
    updateBoardPipe,
    updateSectionPipe,
    type CreateBlockCommand,
    type CreateBoardCommand,
    type CreateSectionCommand,
    type MoveBlockCommand,
    type PinSpotlightCommand,
    type SetBlockVisibilityCommand,
    type UpdateBlockConfigCommand,
    type UpdateBoardCommand,
    type UpdateSectionCommand,
} from "../dto/board.dto.js";

export const BOARD_HTTP_PORT = "COSMOS_BOARD_HTTP_PORT";

@Controller()
export class BoardController {
    constructor(
        @Inject(BOARD_HTTP_PORT)
        private readonly board: BoardHttpPort,
    ) {}

    @Get("boards")
    async listBoards() {
        return this.board.listBoards();
    }

    @Post("boards/ensure-default")
    async ensureDefaultBoard() {
        try {
            return await this.board.ensureDefaultBoard();
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("boards/:boardId")
    async getBoard(@Param("boardId") boardId: string) {
        const result = await this.board.getBoard(boardId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Board not found: ${boardId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("boards")
    async createBoard(@Body(createBoardPipe) parsed: CreateBoardCommand) {
        try {
            return await this.board.createBoard(parsed);
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("boards/:boardId")
    async updateBoard(
        @Param("boardId") boardId: string,
        @Body(updateBoardPipe) parsed: UpdateBoardCommand,
    ) {
        try {
            return await this.board.updateBoard({ boardId, ...parsed });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("boards/:boardId/removals")
    async deleteBoard(@Param("boardId") boardId: string) {
        try {
            await this.board.deleteBoard(boardId);
            return { ok: true, id: boardId, action: "board.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-sections")
    async createBoardSection(@Body(createSectionPipe) parsed: CreateSectionCommand) {
        try {
            return await this.board.createSection(parsed);
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("board-sections/:sectionId")
    async updateBoardSection(
        @Param("sectionId") sectionId: string,
        @Body(updateSectionPipe) parsed: UpdateSectionCommand,
    ) {
        try {
            return await this.board.updateSection({
                sectionId,
                title: parsed.title,
                position: parsed.position ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-sections/:sectionId/removals")
    async deleteBoardSection(@Param("sectionId") sectionId: string) {
        try {
            await this.board.deleteSection(sectionId);
            return { ok: true, id: sectionId, action: "board_section.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-blocks")
    async createBoardBlock(@Body(createBlockPipe) parsed: CreateBlockCommand) {
        try {
            return await this.board.createBlock(parsed);
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("board-blocks/:blockId")
    async updateBoardBlockConfig(
        @Param("blockId") blockId: string,
        @Body(updateBlockConfigPipe) parsed: UpdateBlockConfigCommand,
    ) {
        try {
            return await this.board.updateBlockConfig({
                blockId,
                config: parsed.config,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-blocks/:blockId/moves")
    async moveBoardBlock(
        @Param("blockId") blockId: string,
        @Body(moveBlockPipe) parsed: MoveBlockCommand,
    ) {
        try {
            return await this.board.moveBlock({ blockId, ...parsed });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-blocks/:blockId/visibility")
    async setBoardBlockVisibility(
        @Param("blockId") blockId: string,
        @Body(setBlockVisibilityPipe) parsed: SetBlockVisibilityCommand,
    ) {
        try {
            return await this.board.setBlockVisibility({
                blockId,
                visible: parsed.visible,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-blocks/:blockId/duplications")
    async duplicateBoardBlock(@Param("blockId") blockId: string) {
        try {
            return await this.board.duplicateBlock(blockId);
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("board-blocks/:blockId/removals")
    async deleteBoardBlock(@Param("blockId") blockId: string) {
        try {
            await this.board.deleteBlock(blockId);
            return { ok: true, id: blockId, action: "board_block.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("spotlight-placements")
    async listSpotlightPlacements(@Query("boardId") boardId?: string) {
        return this.board.listSpotlightPlacements({ boardId: boardId ?? null });
    }

    @Post("spotlight-placements")
    async pinSpotlight(@Body(pinSpotlightPipe) parsed: PinSpotlightCommand) {
        try {
            return await this.board.createSpotlightPlacement(parsed);
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("spotlight-placements/:placementId/removals")
    async unpinSpotlight(@Param("placementId") placementId: string) {
        try {
            await this.board.deleteSpotlightPlacement(placementId);
            return { ok: true, id: placementId, action: "spotlight_placement.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }
}
