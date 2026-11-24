import { fixtureTimestamp, optionProp } from "./shared";
import type { BoardBlock, BoardDetail } from "@cosmos/contracts";
import { HttpCosmosClient } from "@cosmos/transport-http";
import { BoardView } from "@/features/board/view/board-view";
import { BoardBlockList, BoardDndProvider } from "@/features/board/view/board-sortable-blocks";
import type {LabProps} from "../types";

const labBoardClient = Object.assign(new HttpCosmosClient({ baseUrl: "" }), {
    feed: async () => ({
        items: [{
            storyId: "story-fixture-feed",
            storyKind: "event" as const,
            title: "合成阅读流条目",
            summary: null,
            entryId: "entry-fixture-feed",
            sourceId: "source-fixture",
            sourceName: "Cosmos fixture source",
            sourceKind: "rss" as const,
            revisionId: "revision-fixture-feed",
            publishedAt: null,
            assets: [],
        }],
        nextCursor: null,
    }),
});

function buildBoardFixture(state: "default" | "unknown-block"): BoardDetail {
    const timestamp = fixtureTimestamp;
    const hotBlock: BoardBlock = {
        id: "block-fixture-hot",
        sectionId: "section-fixture-hot",
        // source-health 渲染页面传入的插槽，实验室零请求；spotlight/collection
        // 是自取数区块，不在 fixture 中出现（真实流程由浏览器 E2E 覆盖）。
        type: "source-health",
        config: {},
        position: 0,
        visible: true,
        createdAt: timestamp,
        updatedAt: timestamp,
    };
    const feedBlock: BoardBlock = {
        id: "block-fixture-feed",
        sectionId: "section-fixture-feed",
        type: "feed",
        config: {},
        position: 0,
        visible: true,
        createdAt: timestamp,
        updatedAt: timestamp,
    };
    const topicBlock: BoardBlock = {
        id: "block-fixture-topics",
        sectionId: "section-fixture-feed",
        type: "topic-list",
        config: { limit: 5 },
        position: 1,
        visible: true,
        createdAt: timestamp,
        updatedAt: timestamp,
    };
    const unknownBlock: BoardBlock = {
        id: "block-fixture-unknown",
        sectionId: "section-fixture-feed",
        type: "gadget",
        config: {},
        position: 2,
        visible: true,
        createdAt: timestamp,
        updatedAt: timestamp,
    };
    return {
        id: "board-fixture",
        name: "默认看板",
        description: null,
        sections: [
            {
                id: "section-fixture-hot",
                boardId: "board-fixture",
                title: "热点",
                position: 0,
                blocks: [hotBlock],
                createdAt: timestamp,
                updatedAt: timestamp,
            },
            {
                id: "section-fixture-feed",
                boardId: "board-fixture",
                title: "信息流",
                position: 1,
                blocks: state === "unknown-block"
                    ? [feedBlock, topicBlock, unknownBlock]
                    : [feedBlock, topicBlock],
                createdAt: timestamp,
                updatedAt: timestamp,
            },
        ],
        createdAt: timestamp,
        updatedAt: timestamp,
    };
}

/** 拖拽排序的实验室场景：真实 DndContext，命令回调只记录不写服务端。 */
export function renderBoardBlockListLab(props: LabProps) {
    const state = optionProp(props, "state", "default", ["default", "unknown-block"] as const);
    const board = buildBoardFixture(state);
    const section = board.sections[1];
    return (
        <BoardDndProvider board={board} onMoveBlock={async () => undefined}>
            <BoardBlockList
                sectionId={section.id}
                blocks={section.blocks}
                renderBlock={(block) => (
                    <div className="rounded-sm border bg-card px-3 py-2 text-sm">
                        {block.type}（合成区块内容）
                    </div>
                )}
            />
        </BoardDndProvider>
    );
}

export function renderBoardViewLab(props: LabProps) {
    const state = optionProp(props, "state", "default", ["default", "unknown-block"] as const);
    const board = buildBoardFixture(state);
    return (
        <BoardView
            board={board}
            client={labBoardClient}
            planListSlot={(
                <div className="rounded-[var(--radius-panel)] border border-dashed px-6 py-10 text-sm text-muted-foreground">
                    合成采集计划区块。
                </div>
            )}
            topics={[{
                id: "topic-fixture",
                revisionId: "rev-t-fixture",
                title: "Qwen 3.8 发布跟踪",
                purpose: "合成 Topic",
                scope: null,
                memberCount: 3,
                updatedAt: fixtureTimestamp,
            }]}
            openingTopicId={null}
            onOpenTopic={() => undefined}
            onOpenStory={() => undefined}
        />
    );
}

