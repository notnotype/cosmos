import type {
    BoardDetail,
    CollectionSummary,
    SavedView,
    TopicSummary,
} from "@cosmos/contracts";
import type { HttpCosmosClient } from "@cosmos/transport-http";

export type BoardCommands = {
    createSection: (title: string) => Promise<void>;
    updateSection: (sectionId: string, input: { title: string; position?: number }) => Promise<void>;
    deleteSection: (sectionId: string) => Promise<void>;
    createBlock: (
        sectionId: string,
        type: string,
        config: Record<string, unknown>,
    ) => Promise<void>;
    updateBlockConfig: (blockId: string, config: Record<string, unknown>) => Promise<void>;
    deleteBlock: (blockId: string) => Promise<void>;
    moveBlock: (blockId: string, sectionId: string, position: number) => Promise<void>;
    setBlockVisibility: (blockId: string, visible: boolean) => Promise<void>;
    duplicateBlock: (blockId: string) => Promise<void>;
};
