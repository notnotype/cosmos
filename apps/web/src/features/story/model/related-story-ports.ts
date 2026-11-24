import type { RelatedStoryPorts } from "@/features/story/model/related-stories";
import { client } from "@/shared/model/client";

/**
 * 相关内容 v1 的读取端口：只组合已有读合同（search/entity/story），
 * 不引入新的服务端接口，也不参与 Story 的权威关系。
 */
export const RELATED_STORY_PORTS: RelatedStoryPorts = {
    searchByLabelIds: async (labelIds) => {
        return (await client.search({labelIds, limit: 10})).items;
    },
    entity: (entityId) => client.entity(entityId),
    story: (storyId) => client.story(storyId),
};
