import type { StoryReadStateSnapshot } from "@cosmos/api-views";

export interface StoryReadStateRowLike {
    lastSeenRevisionId: string;
    lastSeenAt: Date | string;
}

export function toStoryReadStateSnapshot(
    storyId: string,
    currentRevisionId: string | null,
    row: StoryReadStateRowLike | null | undefined,
): StoryReadStateSnapshot {
    if (!row) {
        return {
            storyId,
            status: "unread",
            lastSeenRevisionId: null,
            updatedSinceLastSeen: false,
            lastSeenAt: null,
        };
    }

    const lastSeenAt = row.lastSeenAt instanceof Date
        ? row.lastSeenAt.toISOString()
        : new Date(row.lastSeenAt).toISOString();

    if (currentRevisionId !== null && row.lastSeenRevisionId === currentRevisionId) {
        return {
            storyId,
            status: "read",
            lastSeenRevisionId: row.lastSeenRevisionId,
            updatedSinceLastSeen: false,
            lastSeenAt,
        };
    }

    return {
        storyId,
        status: "updated",
        lastSeenRevisionId: row.lastSeenRevisionId,
        updatedSinceLastSeen: true,
        lastSeenAt,
    };
}
