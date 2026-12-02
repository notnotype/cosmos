import {
    useState,
} from "react";
import {
    type BoardDetail,
    type BoardSummary,
} from "@cosmos/api-views";
import {
    type BoardCommands,
} from "@/features/board/model/board-commands";
import { applyLocalMove } from "@/features/board/model/board-drag";
import {
    client,
    readError,
} from "@/shared/model/client";
import { messages } from "@/shared/copy/messages";
import type { WorkspaceContext } from "@/shared/model/page-bridge";
import type { useStoryWorkspace } from "@/features/story";
import type { useTopicWorkspace } from "@/features/topics";

type StoryApi = ReturnType<typeof useStoryWorkspace>;
type TopicApi = ReturnType<typeof useTopicWorkspace>;

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useBoardWorkspace(ctx: WorkspaceContext, storyApi: StoryApi, topicApi: TopicApi) {
    const [board, setBoard] = useState<BoardDetail | null>(null);
    const [boards, setBoards] = useState<readonly BoardSummary[]>([]);
    const [boardEditing, setBoardEditing] = useState(false);
    const [boardRefreshToken, setBoardRefreshToken] = useState(0);
    const [newBoardName, setNewBoardName] = useState("");
    const reloadBoards = async (): Promise<void> => {
        setBoards((await client.listBoards()).items);
    };

    /** 看板写命令统一用返回的树刷新当前 Board，保证顺序/可见性与服务端一致。 */
    const boardCommands: BoardCommands = {
        createSection: async (title) => {
            if (!board) {
                return;
            }
            setBoard(await client.createBoardSection({ boardId: board.id, title }));
            await reloadBoards();
        },
        updateSection: async (sectionId, input) => {
            setBoard(await client.updateBoardSection(sectionId, input));
        },
        deleteSection: async (sectionId) => {
            await client.deleteBoardSection(sectionId);
            if (board) {
                setBoard(await client.getBoard(board.id));
                await reloadBoards();
            }
        },
        createBlock: async (sectionId, type, config) => {
            setBoard(await client.createBoardBlock({
                sectionId,
                type: type as Parameters<typeof client.createBoardBlock>[0]["type"],
                config,
            }));
        },
        updateBlockConfig: async (blockId, config) => {
            setBoard(await client.updateBoardBlockConfig(blockId, { config }));
        },
        deleteBlock: async (blockId) => {
            await client.deleteBoardBlock(blockId);
            if (board) {
                setBoard(await client.getBoard(board.id));
            }
        },
        moveBlock: async (blockId, sectionId, position) => {
            // 乐观应用：松手后本地顺序立刻落定，避免先显示旧顺序、等服务端返回后再跳到
            // 新顺序（实测的闪烁）。服务端返回的树随后覆盖它，失败则回滚并报错。
            ctx.setError(null);
            const previous = board;
            if (previous) {
                setBoard(applyLocalMove(previous, blockId, sectionId, position));
            }
            try {
                setBoard(await client.moveBoardBlock(blockId, { sectionId, position }));
            } catch (caught) {
                if (previous) {
                    setBoard(previous);
                }
                ctx.setError(readError(caught));
            }
        },
        setBlockVisibility: async (blockId, visible) => {
            setBoard(await client.setBoardBlockVisibility(blockId, { visible }));
        },
        duplicateBlock: async (blockId) => {
            setBoard(await client.duplicateBoardBlock(blockId));
        },
    };

    const switchBoard = async (boardId: string): Promise<void> => {
        ctx.setError(null);
        try {
            setBoard(await client.getBoard(boardId));
            setBoardEditing(false);
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    const createBoard = async (name: string): Promise<void> => {
        const trimmed = name.trim();
        if (trimmed === "") {
            return;
        }
        ctx.setError(null);
        try {
            setBoard(await client.createBoard({ name: trimmed }));
            await reloadBoards();
            setBoardEditing(true);
            ctx.setNotice(messages.notices.board.created(trimmed));
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    /** 把当前 Story/Topic/Artifact/Workspace 固定到当前看板热点区（Spotlight 人工固定，ADR-0010）。 */
    const pinToBoard = async (
        targetType: "story" | "topic" | "artifact" | "workspace",
        targetId: string,
    ): Promise<void> => {
        if (!board) {
            ctx.setError(messages.notices.board.notLoaded);
            return;
        }
        ctx.setError(null);
        try {
            await client.pinSpotlight({ boardId: board.id, targetType, targetId });
            setBoardRefreshToken((token) => token + 1);
            ctx.setNotice(messages.notices.board.pinned);
        } catch (caught) {
            ctx.setError(readError(caught));
        }
    };

    const bumpBoardRefreshToken = (): void => {
        setBoardRefreshToken((token) => token + 1);
    };


    return {
        board,
        boardCommands,
        boardEditing,
        boardRefreshToken,
        bumpBoardRefreshToken,
        boards,
        createBoard,
        newBoardName,
        pinToBoard,
        setBoard,
        setBoardEditing,
        setBoards,
        setNewBoardName,
        switchBoard,
    };
}
