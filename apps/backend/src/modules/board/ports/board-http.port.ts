import type { BoardDetail, BoardList, SpotlightPlacement, SpotlightPlacementList } from "@cosmos/api-views";
import type { BlockType, SpotlightTargetType } from "../../../shared/primitives/index.js";

export interface BoardHttpPort {
    listBoards(): Promise<BoardList>;
    getBoard(boardId: string): Promise<BoardDetail | null>;
    createBoard(input: { name: string; description?: string | null }): Promise<BoardDetail>;
    updateBoard(input: { boardId: string; name: string; description?: string | null }): Promise<BoardDetail>;
    deleteBoard(boardId: string): Promise<void>;
    ensureDefaultBoard(): Promise<BoardDetail>;
    createSection(input: { boardId: string; title: string; position?: number | null }): Promise<BoardDetail>;
    updateSection(input: { sectionId: string; title: string; position?: number | null }): Promise<BoardDetail>;
    deleteSection(sectionId: string): Promise<void>;
    createBlock(input: {
        sectionId: string;
        type: BlockType;
        config: Record<string, unknown>;
        position?: number | null;
    }): Promise<BoardDetail>;
    updateBlockConfig(input: { blockId: string; config: Record<string, unknown> }): Promise<BoardDetail>;
    moveBlock(input: { blockId: string; sectionId?: string | null; position: number }): Promise<BoardDetail>;
    setBlockVisibility(input: { blockId: string; visible: boolean }): Promise<BoardDetail>;
    duplicateBlock(blockId: string): Promise<BoardDetail>;
    deleteBlock(blockId: string): Promise<void>;
    listSpotlightPlacements(query?: { boardId?: string | null }): Promise<SpotlightPlacementList>;
    createSpotlightPlacement(input: {
        boardId: string;
        targetType: SpotlightTargetType;
        targetId: string;
        reason?: string | null;
        actor?: string | null;
    }): Promise<SpotlightPlacement>;
    deleteSpotlightPlacement(placementId: string): Promise<void>;
}
