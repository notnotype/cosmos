import { z } from "zod";

import { assetStatusSchema, contentKindSchema, readStatusFilterSchema } from "@cosmos/api-views";

export const searchSchema = z.object({
    text: z.string().trim().max(500).default(""),
    sourceId: z.string().default(""),
    publishedAfter: z.string().default(""),
    publishedBefore: z.string().default(""),
    /** 分类（Label）与 Topic 是多选筛选，条件本身存 id 数组，提交时再拼成 search 的逗号串。 */
    labelIds: z.array(z.string()).default([]),
    topicIds: z.array(z.string()).default([]),
    /** LIB-001 的三个维度：作者、媒体类型（内容形态）、录入状态（本地媒体保存状态）。 */
    author: z.string().trim().max(200).default(""),
    contentKind: contentKindSchema.or(z.literal("")).default(""),
    assetStatus: assetStatusSchema.or(z.literal("")).default(""),
    readStatus: readStatusFilterSchema.or(z.literal("")).default(""),
});

export type SearchFormValues = z.input<typeof searchSchema>;

/**
 * 空检索条件。信息库用它起手，首页也用它建一个只读的检索表单实例
 * （`useFeedWorkspace` 需要表单实例才成立），两处必须同源，否则首页与信息库的
 * 「全部内容」口径会分叉。
 */
export const EMPTY_SEARCH_VALUES: SearchFormValues = {
    text: "",
    sourceId: "",
    publishedAfter: "",
    publishedBefore: "",
    labelIds: [],
    topicIds: [],
    author: "",
    contentKind: "",
    assetStatus: "",
    readStatus: "",
};
