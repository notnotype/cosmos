import type { ReactNode } from "react";

import type {
    BoardDetail,
    CollectionSummary,
    SavedView,
    TopicSummary,
} from "@cosmos/api-views";
import type { HttpCosmosClient } from "@cosmos/api-views";

import type { BoardCommands } from "@/features/board/model/board-commands";

export type { BoardCommands } from "@/features/board/model/board-commands";

export type BoardViewProps = {
    board: BoardDetail;
    client: HttpCosmosClient;
    /** 采集计划区块复用页面的计划列表（含启用/停用/手动录入操作）。 */
    planListSlot: ReactNode;
    topics: readonly TopicSummary[];
    openingTopicId: string | null;
    onOpenTopic: (topicId: string) => void;
    onOpenStory: (storyId: string) => void;
    onOpenArtifact?: (storyId: string) => void;
    onOpenWorkspace?: (workspaceId: string) => void;
    /** 编辑模式：显示分区/区块的增删改与排序控件（ADR-0010 决定 1）。 */
    editable?: boolean;
    commands?: BoardCommands;
    savedViews?: readonly SavedView[];
    collections?: readonly CollectionSummary[];
    /** 自取数区块（Spotlight）的刷新信号；pin 之后由页面递增。 */
    refreshToken?: number;
};
