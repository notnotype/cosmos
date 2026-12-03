import { z } from "zod";

export const storyReadStatusSchema = z.enum(["unread", "updated", "read"]);
export type StoryReadStatus = z.infer<typeof storyReadStatusSchema>;

export const readStatusFilterSchema = z.enum([
    "unread",
    "updated",
    "read",
    "unread_or_updated",
]);
export type ReadStatusFilter = z.infer<typeof readStatusFilterSchema>;

export const storyReadStateSnapshotSchema = z.object({
    storyId: z.string(),
    status: storyReadStatusSchema,
    lastSeenRevisionId: z.string().nullable(),
    updatedSinceLastSeen: z.boolean(),
    lastSeenAt: z.string().nullable(),
});
export type StoryReadStateSnapshot = z.infer<typeof storyReadStateSnapshotSchema>;

export const markStoryReadCommandSchema = z.object({
    storyId: z.string().trim().min(1).max(300),
    revisionId: z.string().trim().min(1).max(300).optional(),
}).strict();
export type MarkStoryReadCommand = z.infer<typeof markStoryReadCommandSchema>;

export const markStoryUnreadCommandSchema = z.object({
    storyId: z.string().trim().min(1).max(300),
}).strict();
export type MarkStoryUnreadCommand = z.infer<typeof markStoryUnreadCommandSchema>;

export const batchMarkStoriesReadCommandSchema = z.object({
    storyIds: z.array(z.string().trim().min(1).max(300)).min(1).max(100),
}).strict();
export type BatchMarkStoriesReadCommand = z.infer<typeof batchMarkStoriesReadCommandSchema>;

export const batchMarkStoriesReadResultSchema = z.object({
    items: storyReadStateSnapshotSchema.array(),
    updatedCount: z.number().int().nonnegative(),
});
export type BatchMarkStoriesReadResult = z.infer<typeof batchMarkStoriesReadResultSchema>;

export const readStateListQuerySchema = z.object({
    storyIds: z.string().optional(),
});
export type ReadStateListQuery = z.infer<typeof readStateListQuerySchema>;

export const readStateListSchema = z.object({
    items: storyReadStateSnapshotSchema.array(),
});
export type ReadStateList = z.infer<typeof readStateListSchema>;

export const exportedStoryReadStateSchema = z.object({
    storyId: z.string(),
    lastSeenRevisionId: z.string(),
    lastSeenAt: z.string(),
    updatedAt: z.string(),
});
export type ExportedStoryReadState = z.infer<typeof exportedStoryReadStateSchema>;
