import { fixtureTimestamp, labStorySubtypeOptions, textProp, optionProp } from "./shared";
import type { EntityDetail, EntitySummary, EntryDetail, StoryDetail, TopicDetail } from "@cosmos/contracts";
import {StoryEditPanel} from "@/features/story/view/story-edit-panel";
import {StoryReadingContent} from "@/features/story/view/story-reading-content";
import {TopicPanel} from "@/features/topics";
import {EntityPanel} from "@/features/entities";
import {ThemeSwitcher} from "@/shared/theme/theme-switcher";
import type {CosmosThemePreference} from "@/shared/theme/theme";
import type {LabProps} from "../types";

type StoryLabState =
    | "revision"
    | "empty"
    | "split"
    | "splittable"
    | "split-origin"
    | "legacy-subtype"
    | "representation"
    | "entry-relations"
    | "human-protected";

/** 阅读页两栏共用的 Story 夹具；两个渲染函数各自只取自己那一半所需的 props。 */
export function storyLabFixture(
    state: StoryLabState,
    title: string,
    contentText: string,
): StoryDetail {
    const memberEntry: EntryDetail = {
        id: "entry-fixture",
        sourceId: "source-fixture",
        sourceName: "Cosmos fixture",
        sourceKind: "fixture-rss",
        currentRevisionId: "revision-fixture",
        metrics: null,
        revisions: state === "empty" ? [] : [{
            id: "revision-fixture",
            revision: 1,
            title,
            summary: "A synthetic Story summary.",
            contentText,
            webUrl: null,
            contentKind: "article",
            publisher: null,
            publishedAt: null,
            updatedAt: null,
            sourcePublishedAt: null,
            createdAt: fixtureTimestamp,
            assets: [],
        }],
        observations: [{
            id: "observation-fixture",
            externalId: null,
            externalKey: "fixture:story",
            eventKind: "snapshot",
            webUrl: null,
            capturedAt: fixtureTimestamp,
            sourcePublishedAt: null,
        }],
        relatedStories: [{
            storyId: "story-evidenced-fixture",
            relationType: "evidence_for",
            title: "A fixture event Story this entry is evidence for",
            reason: "同一事件",
        }],
        relations: [],
    };
    const secondEntry: EntryDetail = {
        ...memberEntry,
        id: "entry-fixture-2",
        sourceId: "source-fixture-2",
        sourceName: "Cosmos fixture source 2",
        currentRevisionId: "revision-fixture-2",
        revisions: memberEntry.revisions.map((revision) => ({
            ...revision,
            id: "revision-fixture-2",
            title: "A second fixture member",
        })),
        observations: [],
        relatedStories: [],
        // 场景固定成「第二条转载第一条」：成员行两侧的措辞（转载自 / 被…转载）
        // 与解除入口都能在实验室里看到（ADR-0022 决定 3/7）。
        relations: state === "entry-relations"
            ? [{
                entryId: "entry-fixture",
                relationType: "syndicated_from",
                direction: "outgoing" as const,
                title,
                sourceId: "source-fixture",
                sourceName: "Cosmos fixture",
                producer: "human",
                producerVersion: null,
                confidence: 1,
                evidence: null,
                actor: "user",
                reason: "门户转载官网",
            }]
            : [],
    };
    const story: StoryDetail = {
        story: {
            id: "story-fixture",
            kind: state === "legacy-subtype" ? "media" : "document",
            subtype: state === "legacy-subtype" ? "media.legacy" : null,
            revisionId: "revision-fixture",
            title,
            summary: "A synthetic Story summary.",
            // 时间范围与关键事实是 Story 当前表示的后两项（ADR-0021 决定 1）；
            // 场景固定两端：一个准确时刻 + 一个只有原文的结束端，一条挂出处、
            // 一条无出处、一条指回已不存在的条目，让详情与表单两条路径都能被看到。
            timeRange: state === "representation"
                ? {
                    start: {
                        exact: "2026-01-02T09:30:00.000Z",
                        exactPrecision: "second",
                        fallback: null,
                    },
                    end: {
                        exact: null,
                        exactPrecision: null,
                        fallback: {
                            raw: "昨天下午",
                            lowerBound: "2026-01-02T00:00:00.000Z",
                            precision: "day",
                            timezone: null,
                            confidence: "uncertain",
                        },
                    },
                }
                : null,
            keyFacts: state === "representation"
                ? [
                    { text: "上下文窗口 1M", entryId: "entry-fixture" },
                    { text: "第三方测评认为长文本仍会衰减", entryId: null },
                    { text: "出处指向一条已经删除的信息条目", entryId: "entry-deleted-fixture" },
                ]
                : [],
            // 「人工已修改」是自动写入方停止更新的判据（ADR-0028），只有这条
            // 场景把它打开，其余场景保持 ingest 投影写出的默认值。
            producer: state === "human-protected" ? "human" : "system",
            status: state === "split" ? "split" : "active",
            replacedBy: state === "split"
                ? [
                    { storyId: "story-successor-a", title: "Fixture successor A", kind: "event" },
                    { storyId: "story-successor-b", title: "Fixture successor B", kind: "document" },
                ]
                : [],
            // 后继指向原条的反向边：拆分来源回链靠它渲染（维护者 2026-10-05）。
            splitFrom: state === "split-origin"
                ? { storyId: "story-shell", title: "Fixture 原条", kind: "event" }
                : null,
        },
        entry: state === "split" ? null : memberEntry,
        entries: state === "split"
            ? []
            : state === "splittable" || state === "entry-relations"
                ? [memberEntry, secondEntry]
                : [memberEntry],
        entities: [],
        topics: [],
        labels: [],
        favorited: false,
        evidence: [{
            entryId: "entry-evidence-fixture",
            sourceId: "source-fixture",
            sourceName: "Cosmos fixture source",
            relationType: "evidence_for",
            title: "A fixture entry that supports this Story",
            producer: "human",
            producerVersion: null,
            confidence: 1,
            evidence: "官方公告",
            actor: null,
            reason: "同一事件",
        }],
    };
    return story;
}

/** 阅读页左栏：只读内容区块（成员、证据、时间线、相关内容、媒体）。 */
export function renderStoryReadingContentLab(props: LabProps) {
    const state = optionProp(
        props,
        "state",
        "representation",
        ["revision", "empty", "split", "split-origin", "representation", "entry-relations", "human-protected"] as const,
    );
    const title = textProp(props, "title", "Cosmos fixture story");
    const contentText = textProp(props, "contentText", "A synthetic Story body for component inspection.");
    return (
        <StoryReadingContent
            busy={false}
            entryCandidates={[
                { id: "entry-fixture", title, sourceName: "Cosmos fixture", isMember: true },
                { id: "entry-fixture-2", title: "A second fixture member", sourceName: "Cosmos fixture source 2", isMember: true },
                { id: "entry-relation-candidate", title: "A third fixture entry", sourceName: "Cosmos fixture source 3", isMember: false },
            ]}
            onLinkEntryRelation={async () => undefined}
            onUnlinkEntryRelation={async () => undefined}
            relatedStories={[{
                storyId: "story-related-fixture",
                title: "A related but different fixture Story",
                reason: "共享分类：开发",
            }]}
            story={storyLabFixture(state, title, contentText)}
        />
    );
}

/** 阅读页右栏：会改写 Story 的动作与编排。 */
export function renderStoryEditPanelLab(props: LabProps) {
    const state = optionProp(
        props,
        "state",
        "splittable",
        ["revision", "split", "splittable", "split-origin", "legacy-subtype", "representation"] as const,
    );
    const title = textProp(props, "title", "Cosmos fixture story");
    const contentText = textProp(props, "contentText", "A synthetic Story body for component inspection.");
    return (
        <StoryEditPanel
            story={storyLabFixture(state, title, contentText)}
            onUpdateStoryRevision={async () => undefined}
            onMergeStory={async () => undefined}
            onSplitStory={async () => undefined}
            onSearchMergeTargets={async () => [
                { storyId: "story-merge-candidate", title: "A fixture Story to merge into" },
                { storyId: "story-fixture", title },
            ]}
            entryCandidates={[
                { id: "entry-fixture", title, sourceName: "Cosmos fixture", isMember: true },
                { id: "entry-fixture-2", title: "A second fixture member", sourceName: "Cosmos fixture source 2", isMember: true },
                { id: "entry-relation-candidate", title: "A third fixture entry", sourceName: "Cosmos fixture source 3", isMember: false },
            ]}
            onLoadStoryUserState={async () => ({
                favorite: true,
                labels: [{ id: "label-fixture", name: "开发" }],
                collections: [{ id: "collection-fixture", name: "Fixture collection" }],
                annotations: [{ id: "annotation-fixture", name: "A fixture note" }],
                placements: [{ id: "placement-fixture", name: "board-fixture" }],
            })}
            onMigrateStoryUserState={async () => undefined}
            onToggleFavorite={async () => undefined}
            subtypeOptions={labStorySubtypeOptions}
        />
    );
}

export function renderThemeSwitcherLab(props: LabProps) {
    const value = optionProp(
        props,
        "value",
        "system",
        ["system", "macos-light", "macos-night"] as const,
    );
    return (
        <ThemeSwitcher
            onValueChange={() => undefined}
            value={value as CosmosThemePreference}
        />
    );
}

export function renderTopicPanelLab(props: LabProps) {
    const title = textProp(props, "title", "Cosmos fixture topic");
    const purpose = textProp(props, "purpose", "一个用于组件检查的合成 Topic。");
    const state = optionProp(props, "state", "members", ["members", "empty", "removed"] as const);
    const topic: TopicDetail = {
        topic: {
            id: "topic-fixture",
            revisionId: "rev-t-fixture",
            title,
            purpose,
            scope: null,
        },
        members: state === "empty"
            ? []
            : [{
                storyId: "story-fixture-a",
                role: "core",
                reason: "seed",
                actor: "user",
                revision: 1,
                removed: false,
            }, {
                storyId: "story-fixture-b",
                role: "background",
                reason: "背景",
                actor: "user",
                revision: 1,
                removed: state === "removed",
            }],
    };
    return (
        <TopicPanel
            onClose={() => undefined}
            topic={topic}
            onUpdateTopic={async () => undefined}
            onUpdateMemberRole={async () => undefined}
            onRemoveMember={async () => undefined}
            onRestoreMember={async () => undefined}
        />
    );
}

export function renderEntityPanelLab(props: LabProps) {
    const name = textProp(props, "name", "Jeff Dean");
    const type = optionProp(props, "type", "person", ["person", "organization", "model"] as const);
    const state = optionProp(props, "state", "linked", ["linked", "empty"] as const);
    const targetOptions: readonly EntitySummary[] = [{
        id: "entity-fixture-loop",
        revisionId: "rev-e-fixture-loop",
        type: "organization",
        name: "Discovery Loop",
        storyCount: 0,
        relationCount: 0,
        updatedAt: fixtureTimestamp,
    }];
    const entity: EntityDetail = {
        entity: {
            id: "entity-fixture",
            revisionId: "rev-e-fixture",
            type,
            name,
        },
        aliases: ["Jeffrey Dean"],
        stories: state === "empty"
            ? []
            : [{
                storyId: "story-fixture-a",
                producer: "human",
                producerVersion: null,
                confidence: 1,
                evidence: null,
                actor: "user",
                reason: null,
            }],
        relations: state === "empty"
            ? []
            : [{
                fromEntityId: "entity-fixture",
                toEntityId: "entity-fixture-loop",
                relationType: "founded",
                producer: "human",
                producerVersion: null,
                confidence: 0.9,
                evidence: null,
                actor: "user",
                reason: "已知履历",
            }],
    };
    return (
        <EntityPanel
            onClose={() => undefined}
            entity={entity}
            entityOptions={targetOptions}
            onUpdateEntity={async () => undefined}
            onAddAlias={async () => undefined}
            onRemoveAlias={async () => undefined}
            onUnlinkStory={async () => undefined}
            onCreateRelation={async () => undefined}
            onRemoveRelation={async () => undefined}
        />
    );
}

/**
 * 实验室的只读客户端：阅读流区块是自取数区块，这里给 feed 一个固定响应，让它在
 * 实验室里渲染出内容而不是失败占位；其余方法不覆盖，本 fixture 不触发它们。
 */
