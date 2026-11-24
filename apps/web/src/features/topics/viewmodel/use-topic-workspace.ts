import {
    useCallback,
    useState,
} from "react";
import {
    type Annotation,
    type TopicDetail,
    type TopicMemberRole,
    type TopicSummary,
    type UpdateTopicCommand,
} from "@cosmos/contracts";
import { CosmosTransportError } from "@cosmos/transport-http";
import {
    client,
    readError,
} from "@/shared/model/client";
import { messages } from "@/shared/copy/messages";
import { useGuardedList } from "@/shared/utils/list-write-guard";
import type { WorkspaceContext } from "@/shared/model/page-bridge";
import type { useStoryWorkspace } from "@/features/story";

type StoryApi = ReturnType<typeof useStoryWorkspace>;

/** 详情页的读取结果：**「读不到」是这一页的正常状态，不是错误横幅**（区别于其它失败）。 */
export type TopicDetailOutcome = "ok" | "not_found" | "failed";

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useTopicWorkspace(ctx: WorkspaceContext, storyApi: StoryApi) {
    const [topics, setTopics] = useState<readonly TopicSummary[]>([]);
    /**
     * 首屏读取与动作后的重读都会写这个列表：先发起的那次读取晚落地时，
     * 会把刚建的 Topic 从侧栏抹掉（实测：创建后 7 秒内消失，且不会自己回来）。
     */
    const topicList = useGuardedList(setTopics);
    const [topic, setTopic] = useState<TopicDetail | null>(null);
    const [openingTopicId, setOpeningTopicId] = useState<string | null>(null);
    const [topicAnnotations, setTopicAnnotations] = useState<readonly Annotation[]>([]);
    const loadTopics = useCallback(async (): Promise<void> => {
        const read = topicList.beginRead();
        try {
            const page = await client.listTopics({ limit: 50 });
            topicList.writeFromRead(page.items, read);
        } catch {
            // 话题列表读取失败不阻断主 Feed；显式打开时才暴露错误。
        }
    }, [topicList]);

    const openTopic = async (topicId: string): Promise<void> => {
        setOpeningTopicId(topicId);
        ctx.setError(null);
        try {
            const topicDetail = await client.topic(topicId);
            const annotationList = await client.listAnnotations({
                targetType: "topic",
                targetId: topicDetail.topic.id,
            });
            setTopic(topicDetail);
            setTopicAnnotations(annotationList.items);
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            setOpeningTopicId(null);
        }
    };

    /**
     * 详情页读取（`/topics/:id`）：只读话题本身，不连带批注（那由 `openTopic` 负责）。
     * 404 单独成一档——路由 id 失效时页面要给「读不到 + 回列表」，而不是错误横幅。
     *
     * 依赖写成 `ctx.setError` 而不是整个 `ctx`：调用方若每次渲染新建 context 对象，
     * 这个回调的身份仍要稳定（页面把它放进挂载 effect 的依赖里，身份变了就会自激取数）。
     */
    const { setError } = ctx;
    const loadTopicDetail = useCallback(async (topicId: string): Promise<TopicDetailOutcome> => {
        try {
            setTopic(await client.topic(topicId));
            setError(null);
            return "ok";
        } catch (caught) {
            if (caught instanceof CosmosTransportError && caught.status === 404) {
                setTopic(null);
                return "not_found";
            }
            setError(readError(caught));
            return "failed";
        }
    }, [setError]);

    const updateTopic = async (command: UpdateTopicCommand): Promise<void> => {
        if (!topic) {
            return;
        }
        const updated = await client.updateTopic(topic.topic.id, command);
        setTopic(updated);
        ctx.setNotice(messages.notices.topic.fieldsSaved);
        await loadTopics();
    };

    const updateTopicMemberRole = async (
        storyId: string,
        role: TopicMemberRole,
    ): Promise<void> => {
        if (!topic) {
            return;
        }
        const updated = await client.updateTopicMemberRole(topic.topic.id, {
            storyId,
            role,
        });
        setTopic(updated);
        ctx.setNotice(messages.notices.topic.memberRoleUpdated);
    };

    const removeTopicMember = async (storyId: string): Promise<void> => {
        if (!topic) {
            return;
        }
        const updated = await client.removeTopicMember(topic.topic.id, { storyId });
        setTopic(updated);
        ctx.setNotice(messages.notices.topic.memberRemoved);
    };

    const restoreTopicMember = async (
        storyId: string,
        role: TopicMemberRole,
    ): Promise<void> => {
        if (!topic) {
            return;
        }
        const updated = await client.restoreTopicMember(topic.topic.id, {
            storyId,
            role,
        });
        setTopic(updated);
        ctx.setNotice(messages.notices.topic.memberRestored);
    };

    const refreshTopicAnnotations = async (): Promise<void> => {
        if (!topic) {
            return;
        }
        const list = await client.listAnnotations({
            targetType: "topic",
            targetId: topic.topic.id,
        });
        setTopicAnnotations(list.items);
    };

    const createTopicAnnotation = async (input: {
        body: string;
        quote?: string | null;
    }): Promise<void> => {
        if (!topic) {
            return;
        }
        await client.createAnnotation({
            targetType: "topic",
            targetId: topic.topic.id,
            body: input.body,
            quote: input.quote ?? null,
        });
        ctx.setNotice(messages.notices.topic.annotationCreated);
        await refreshTopicAnnotations();
    };

    const updateTopicAnnotation = async (
        annotationId: string,
        input: { body: string; quote?: string | null },
    ): Promise<void> => {
        if (!topic) {
            return;
        }
        await client.updateAnnotation(annotationId, {
            body: input.body,
            quote: input.quote ?? null,
        });
        ctx.setNotice(messages.notices.topic.annotationUpdated);
        await refreshTopicAnnotations();
    };

    const deleteTopicAnnotation = async (annotationId: string): Promise<void> => {
        if (!topic) {
            return;
        }
        await client.deleteAnnotation(annotationId);
        ctx.setNotice(messages.notices.topic.annotationDeleted);
        await refreshTopicAnnotations();
    };

    const joinTopic = async (topicId: string, role: TopicMemberRole): Promise<void> => {
        if (!storyApi.story) {
            return;
        }
        await client.addTopicMember(topicId, {
            storyId: storyApi.story.story.id,
            role,
        });
        await loadTopics();
    };

    /**
     * 对象页（`/topics`）建话题：成员随后从 Story 页加入。
     * 这里**没有**「建话题并带上当前 Story」的变体——ADR-0029 决策 1 把创建放在对象页、
     * 把关联留在 Story 页；两个入口合并成一个，就不会再长出第二条创建路径。
     */
    const createTopic = async (title: string, purpose: string): Promise<void> => {
        await client.createTopic({ title, purpose });
        ctx.setNotice(messages.notices.topic.created(title));
        await loadTopics();
    };


    return {
        createTopic,
        createTopicAnnotation,
        deleteTopicAnnotation,
        joinTopic,
        loadTopicDetail,
        loadTopics,
        openTopic,
        openingTopicId,
        removeTopicMember,
        restoreTopicMember,
        setTopic,
        topic,
        topicAnnotations,
        topics,
        updateTopic,
        updateTopicAnnotation,
        updateTopicMemberRole,
    };
}
