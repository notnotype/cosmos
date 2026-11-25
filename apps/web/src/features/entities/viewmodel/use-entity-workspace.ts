import {
    useCallback,
    useState,
} from "react";
import {
    type EntityDetail,
    type EntityRelationType,
    type EntitySummary,
    type EntityType,
    type UpdateEntityCommand,
} from "@cosmos/api-views";
import {
    client,
    readError,
} from "@/shared/model/client";
import { messages } from "@/shared/copy/messages";
import { useGuardedList } from "@/shared/utils/list-write-guard";
import type { WorkspaceContext } from "@/shared/model/page-bridge";
import type { useStoryWorkspace } from "@/features/story";

type StoryApi = ReturnType<typeof useStoryWorkspace>;

/** 由 G06 切片 4 从 page.tsx 拆出的域 hook（搬运，未改行为）。 */
export function useEntityWorkspace(ctx: WorkspaceContext, storyApi: StoryApi) {
    const [entities, setEntities] = useState<readonly EntitySummary[]>([]);
    /**
     * 首屏读取与动作后的重读都会写这个列表：先发起的那次读取晚落地时，
     * 会把刚建的实体从侧栏抹掉（实测：创建后 7 秒内消失，且不会自己回来）。
     */
    const entityList = useGuardedList(setEntities);
    const [entity, setEntity] = useState<EntityDetail | null>(null);
    const [openingEntityId, setOpeningEntityId] = useState<string | null>(null);
    const loadEntities = useCallback(async (): Promise<void> => {
        const read = entityList.beginRead();
        try {
            const page = await client.listEntities({ limit: 50 });
            entityList.writeFromRead(page.items, read);
        } catch {
            // 实体列表读取失败不阻断主 Feed；显式打开时才暴露错误。
        }
    }, [entityList]);

    const openEntity = async (entityId: string): Promise<void> => {
        setOpeningEntityId(entityId);
        ctx.setError(null);
        try {
            setEntity(await client.entity(entityId));
        } catch (caught) {
            ctx.setError(readError(caught));
        } finally {
            setOpeningEntityId(null);
        }
    };

    const updateEntityPage = async (command: UpdateEntityCommand): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.updateEntity(entity.entity.id, command);
        setEntity(updated);
        await loadEntities();
    };

    const addEntityAliasPage = async (name: string): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.addEntityAlias(entity.entity.id, { name });
        setEntity(updated);
        await loadEntities();
    };

    const removeEntityAliasPage = async (name: string): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.removeEntityAlias(entity.entity.id, { name });
        setEntity(updated);
        await loadEntities();
    };

    const refreshStoryAfterEntityChange = async (): Promise<void> => {
        if (!storyApi.story) {
            return;
        }
        const nextStory = await client.story(storyApi.story.story.id);
        storyApi.setStory(nextStory);
        await loadEntities();
        await storyApi.refreshRelatedStories(nextStory);
    };

    const unlinkStoryFromEntityPage = async (storyId: string): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.unlinkStoryEntity({
            storyId,
            entityId: entity.entity.id,
        });
        setEntity(updated);
        await loadEntities();
        if (storyApi.story?.story.id === storyId) {
            storyApi.setStory(await client.story(storyId));
        }
    };

    const createRelationFromEntityPage = async (
        toEntityId: string,
        relationType: EntityRelationType,
    ): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.createEntityRelation({
            fromEntityId: entity.entity.id,
            toEntityId,
            relationType,
        });
        setEntity(updated);
        await loadEntities();
    };

    const removeRelationFromEntityPage = async (relation: {
        fromEntityId: string;
        toEntityId: string;
        relationType: string;
    }): Promise<void> => {
        if (!entity) {
            return;
        }
        const updated = await client.removeEntityRelation(relation);
        setEntity(updated);
        await loadEntities();
    };

    const linkEntityToStory = async (entityId: string): Promise<void> => {
        if (!storyApi.story) {
            return;
        }
        await client.linkStoryEntity({
            storyId: storyApi.story.story.id,
            entityId,
        });
        await refreshStoryAfterEntityChange();
    };

    /**
     * 对象页（`/entities`）建 Entity：不绑定任何 Story，关联在 Story 页做。
     * 同样**没有**「建 Entity 并关联当前 Story」的变体，理由见 `use-topic-workspace` 的 `createTopic`。
     */
    const createEntity = async (name: string, type: string): Promise<void> => {
        await client.createEntity({ name, type: type as EntityType });
        ctx.setNotice(messages.notices.entity.created(name));
        await loadEntities();
    };

    const unlinkEntityFromStory = async (entityId: string): Promise<void> => {
        if (!storyApi.story) {
            return;
        }
        await client.unlinkStoryEntity({
            storyId: storyApi.story.story.id,
            entityId,
        });
        await refreshStoryAfterEntityChange();
    };


    return {
        addEntityAliasPage,
        createEntity,
        createRelationFromEntityPage,
        entities,
        entity,
        linkEntityToStory,
        loadEntities,
        openEntity,
        openingEntityId,
        removeEntityAliasPage,
        removeRelationFromEntityPage,
        setEntity,
        unlinkEntityFromStory,
        unlinkStoryFromEntityPage,
        updateEntityPage,
    };
}
