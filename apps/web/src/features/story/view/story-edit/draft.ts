import type {
    Annotation,
    CollectionSummary,
    EntitySummary,
    LabelRef,
    MigrateStoryUserStateCommand,
    SplitStoryCommand,
    StoryDetail,
    StorySubtype,
    TopicMemberRole,
    TopicSummary,
    UpdateStoryRevisionCommand,
} from "@cosmos/api-views";

import type { StoryEntryOption } from "@/features/story/model/entry-option";
import {
    storyTimeRangeToDraft,
    type StoryTimeRangeDraft,
} from "@/features/story/model/story-time-range-draft";
import type { StoryUserStateSnapshot } from "@/features/story/model/story-user-state";
import type { MergeTargetCandidate } from "@/features/story/view/story-panel/merge-target-select";
import {
    storyKeyFactsToDraft,
    type StoryKeyFactDraft,
} from "@/features/story/view/story-panel/representation-form";

export type StoryDraftBaseline = {
    title: string;
    kind: StoryDetail["story"]["kind"];
    subtype: string | null;
    timeRange: StoryTimeRangeDraft;
    keyFacts: StoryKeyFactDraft[];
};

export function storyDraftBaseline(
    story: StoryDetail,
    draft?: StoryDraftBaseline,
): StoryDraftBaseline {
    if (draft !== undefined) {
        return draft;
    }
    return {
        title: story.story.title,
        kind: story.story.kind,
        subtype: story.story.subtype,
        timeRange: storyTimeRangeToDraft(story.story.timeRange),
        keyFacts: storyKeyFactsToDraft(story.story.keyFacts),
    };
}

export type Props = {
    story: StoryDetail;
    onUpdateStoryRevision: (command: UpdateStoryRevisionCommand) => Promise<void>;
    onMergeStory: (obsoleteStoryId: string) => Promise<void>;
    /** 受管理 subtype 目录（ORG-013）；读取失败时下拉只有「无 subtype」。 */
    subtypeOptions?: readonly StorySubtype[];
    /** 拆分 Story（ADR-0012）：一次提交全部后继与显式关系映射。 */
    onSplitStory?: (command: SplitStoryCommand) => Promise<void>;
    topics?: readonly TopicSummary[];
    onJoinTopic?: (topicId: string, role: TopicMemberRole) => Promise<void>;
    entityOptions?: readonly EntitySummary[];
    onLinkEntity?: (entityId: string) => Promise<void>;
    onUnlinkEntity?: (entityId: string) => Promise<void>;
    labelOptions?: readonly LabelRef[];
    collections?: readonly Pick<CollectionSummary, "id" | "name" | "containsStory">[];
    onAttachLabel?: (labelId: string) => Promise<void>;
    onDetachLabel?: (labelId: string) => Promise<void>;
    onToggleCollection?: (collectionId: string, member: boolean) => Promise<void>;
    annotations?: readonly Annotation[];
    onCreateAnnotation?: (input: { body: string; quote?: string | null }) => Promise<void>;
    onUpdateAnnotation?: (
        annotationId: string,
        input: { body: string; quote?: string | null },
    ) => Promise<void>;
    onDeleteAnnotation?: (annotationId: string) => Promise<void>;
    /** 固定到当前看板的 Spotlight 区块（ADR-0010 人工固定）。 */
    onPinToBoard?: () => Promise<void>;
    onToggleFavorite?: () => Promise<void>;
    togglingFavorite?: boolean;
    submitToggleReadState?: () => Promise<void>;
    togglingReadState?: boolean;
    /** 打开拆分家族里的后继 Story（历史壳的「已拆分为 N 条」列表）。 */
    onOpenRelatedStory?: (storyId: string) => Promise<void>;
    /**
     * 按标题搜索归并目标。候选复用既有 `GET /search`，不新增读查询；调用方负责按
     * storyId 去重并排除当前 Story（`MergeTargetSelect` 再兜一层排除）。
     */
    onSearchMergeTargets: (text: string) => Promise<readonly MergeTargetCandidate[]>;
    /** 关键事实出处候选：本 Story 的成员 + 全量已加载条目（ADR-0021 决定 3）。 */
    entryCandidates?: readonly StoryEntryOption[];
    entryOptions?: readonly { id: string; title: string; sourceName: string }[];
    /** 读取拆分家族某个成员上的 Story 级用户状态（ADR-0020 迁移表单的来源侧）。 */
    onLoadStoryUserState?: (storyId: string) => Promise<StoryUserStateSnapshot>;
    /** 在同一个拆分家族内迁移 Story 级用户状态；反向调用即撤销。 */
    onMigrateStoryUserState?: (input: {
        sourceStoryId: string;
        command: MigrateStoryUserStateCommand;
    }) => Promise<void>;
    /**
     * 上报「有没有未保存的编辑」。阅读页据此决定后台事件到达时是静默重读还是先问用户
     * （ADR-0029 决策 7：正在编辑时不覆盖）。
     */
    onUnsavedChange?: (unsaved: boolean) => void;
    /**
     * 左栏的成员行与证据表单也写入，因此 busy 与错误行由本组件持有、跨两栏共用：
     * 不共用的话，左栏失败的错误会显示在右栏看不见的地方，用户只看到按钮弹回来。
     */
    busy?: boolean;
    setBusy?: (busy: boolean) => void;
    actionError?: string | null;
    setActionError?: (message: string | null) => void;
};
