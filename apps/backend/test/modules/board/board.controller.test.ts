import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    ArtifactNotFoundError,
    BoardBlockNotFoundError,
    BoardNameConflictError,
    BoardNotFoundError,
    SpotlightPlacementNotFoundError,
    WorkspaceNotFoundError,
} from "@cosmos/backend";
import { BoardController } from "../../../src/modules/board/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function makeController(port: Record<string, unknown>) {
    return withPipes(new BoardController(port as never));
}

describe("BoardController boards, sections, blocks and spotlight placements", () => {
    it("seeds, reads and writes boards with tree responses and mapped errors", async () => {
        const block = {
            id: "block-a", sectionId: "section-a", type: "feed", config: {}, position: 0, visible: true,
            createdAt: "2026-09-09T00:00:00.000Z", updatedAt: "2026-09-09T00:00:00.000Z",
        };
        const board = {
            id: "board-a", name: "默认看板", description: null,
            sections: [{
                id: "section-a", boardId: "board-a", title: "信息流", position: 0, blocks: [block],
                createdAt: "2026-09-09T00:00:00.000Z", updatedAt: "2026-09-09T00:00:00.000Z",
            }],
            createdAt: "2026-09-09T00:00:00.000Z", updatedAt: "2026-09-09T00:00:00.000Z",
        };
        const placement = {
            id: "placement-a", boardId: "board-a", targetType: "story", targetId: "story-a",
            source: "manual", reason: null, actor: null, expiresAt: null, targetTitle: "Story A",
            createdAt: "2026-09-09T00:00:00.000Z", updatedAt: "2026-09-09T00:00:00.000Z",
        };
        const repo = {
            listBoards: vi.fn().mockResolvedValue({ items: [{ ...board, sectionCount: 1 }] }),
            ensureDefaultBoard: vi.fn().mockResolvedValue(board),
            getBoard: vi.fn().mockResolvedValue(board),
            createBoard: vi.fn().mockResolvedValue(board),
            updateBoard: vi.fn().mockResolvedValue(board),
            deleteBoard: vi.fn().mockResolvedValue(undefined),
            createSection: vi.fn().mockResolvedValue(board),
            updateSection: vi.fn().mockResolvedValue(board),
            deleteSection: vi.fn().mockResolvedValue(undefined),
            createBlock: vi.fn().mockResolvedValue(board),
            updateBlockConfig: vi.fn().mockResolvedValue(board),
            moveBlock: vi.fn().mockResolvedValue(board),
            setBlockVisibility: vi.fn().mockResolvedValue(board),
            duplicateBlock: vi.fn().mockResolvedValue(board),
            deleteBlock: vi.fn().mockResolvedValue(undefined),
            listSpotlightPlacements: vi.fn().mockResolvedValue({ items: [placement] }),
            createSpotlightPlacement: vi.fn().mockResolvedValue(placement),
            deleteSpotlightPlacement: vi.fn().mockResolvedValue(undefined),
        };
        const ctrl = makeController(repo);

        await expect(ctrl.listBoards()).resolves.toMatchObject({ items: [expect.objectContaining({ sectionCount: 1 })] });
        await expect(ctrl.ensureDefaultBoard()).resolves.toMatchObject({ id: "board-a" });
        await expect(ctrl.getBoard("board-a")).resolves.toMatchObject({ sections: [expect.objectContaining({ title: "信息流" })] });

        await ctrl.createBoard({ name: "工作", description: null } as never);
        expect(repo.createBoard).toHaveBeenCalledWith({ name: "工作", description: null });
        await ctrl.updateBoard("board-a", { name: "改" } as never);
        expect(repo.updateBoard).toHaveBeenCalledWith({ boardId: "board-a", name: "改" });
        await expect(ctrl.deleteBoard("board-a")).resolves.toMatchObject({ ok: true, action: "board.deleted" });

        await ctrl.createBoardSection({ boardId: "board-a", title: "热点" } as never);
        await ctrl.updateBoardSection("section-a", { title: "改" } as never);
        expect(repo.updateSection).toHaveBeenCalledWith({ sectionId: "section-a", title: "改", position: null });
        await expect(ctrl.deleteBoardSection("section-a")).resolves.toMatchObject({ action: "board_section.deleted" });

        await ctrl.createBoardBlock({ sectionId: "section-a", type: "feed", config: { savedViewId: "view-a" } } as never);
        await ctrl.createBoardBlock({ sectionId: "section-a", type: "artifact-list", config: { limit: 12 } } as never);
        expect(repo.createBlock).toHaveBeenLastCalledWith({ sectionId: "section-a", type: "artifact-list", config: { limit: 12 } });
        await ctrl.createBoardBlock({ sectionId: "section-a", type: "workspace-list", config: { limit: 8 } } as never);
        expect(repo.createBlock).toHaveBeenLastCalledWith({ sectionId: "section-a", type: "workspace-list", config: { limit: 8 } });
        await ctrl.updateBoardBlockConfig("block-a", { config: { limit: 5 } } as never);
        await ctrl.moveBoardBlock("block-a", { position: 1 } as never);
        await ctrl.setBoardBlockVisibility("block-a", { visible: false } as never);
        await expect(ctrl.duplicateBoardBlock("block-a")).resolves.toMatchObject({ id: "board-a" });
        await expect(ctrl.deleteBoardBlock("block-a")).resolves.toMatchObject({ action: "board_block.deleted" });

        await expect(makeController({ getBoard: vi.fn().mockResolvedValue(null) }).getBoard("missing")).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ updateBoard: vi.fn().mockRejectedValue(new BoardNotFoundError("missing")) })
            .updateBoard("missing", { name: "x" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ createBoard: vi.fn().mockRejectedValue(new BoardNameConflictError("工作")) })
            .createBoard({ name: "工作" } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ createBlock: vi.fn() }).createBoardBlock({ sectionId: "section-a", type: "gadget", config: {} } as never))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(makeController({ updateBlockConfig: vi.fn().mockRejectedValue(new BoardBlockNotFoundError("missing")) })
            .updateBoardBlockConfig("missing", { config: {} } as never)).rejects.toBeInstanceOf(NotFoundException);

        await expect(ctrl.listSpotlightPlacements("board-a")).resolves.toMatchObject({ items: [expect.objectContaining({ targetTitle: "Story A" })] });
        await expect(ctrl.pinSpotlight({ boardId: "board-a", targetType: "story", targetId: "story-a" } as never)).resolves.toMatchObject({ id: "placement-a" });
        const artifactPlacement = {
            ...placement,
            id: "placement-artifact",
            targetType: "artifact",
            targetId: "artifact-a",
            targetTitle: "深入报告 A",
            targetStoryId: "story-a",
        };
        repo.createSpotlightPlacement.mockResolvedValueOnce(artifactPlacement);
        await expect(ctrl.pinSpotlight({ boardId: "board-a", targetType: "artifact", targetId: "artifact-a" } as never))
            .resolves.toMatchObject({ id: "placement-artifact", targetType: "artifact", targetStoryId: "story-a" });
        expect(repo.createSpotlightPlacement).toHaveBeenLastCalledWith({
            boardId: "board-a",
            targetType: "artifact",
            targetId: "artifact-a",
        });
        const workspacePlacement = {
            ...placement,
            id: "placement-workspace",
            targetType: "workspace",
            targetId: "workspace-a",
            targetTitle: "AI 专题工作区",
            targetStoryId: null,
        };
        repo.createSpotlightPlacement.mockResolvedValueOnce(workspacePlacement);
        await expect(ctrl.pinSpotlight({ boardId: "board-a", targetType: "workspace", targetId: "workspace-a" } as never))
            .resolves.toMatchObject({ id: "placement-workspace", targetType: "workspace", targetTitle: "AI 专题工作区" });
        expect(repo.createSpotlightPlacement).toHaveBeenLastCalledWith({
            boardId: "board-a",
            targetType: "workspace",
            targetId: "workspace-a",
        });
        await expect(ctrl.unpinSpotlight("placement-a")).resolves.toMatchObject({ action: "spotlight_placement.deleted" });
        await expect(makeController({ createSpotlightPlacement: vi.fn() }).pinSpotlight({ boardId: "board-a", targetType: "gadget", targetId: "x" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
        await expect(makeController({ createSpotlightPlacement: vi.fn().mockRejectedValue(new ArtifactNotFoundError("missing-artifact")) })
            .pinSpotlight({ boardId: "board-a", targetType: "artifact", targetId: "missing-artifact" } as never))
            .rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ createSpotlightPlacement: vi.fn().mockRejectedValue(new WorkspaceNotFoundError("missing-workspace")) })
            .pinSpotlight({ boardId: "board-a", targetType: "workspace", targetId: "missing-workspace" } as never))
            .rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ deleteSpotlightPlacement: vi.fn().mockRejectedValue(new SpotlightPlacementNotFoundError("missing")) })
            .unpinSpotlight("missing")).rejects.toBeInstanceOf(NotFoundException);
    });
});
