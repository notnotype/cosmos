import type { StoryReadStateSnapshot } from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";
import { Badge } from "@/shared/ui/badge";

const VARIANT_BY_STATUS = {
    unread: "default",
    updated: "outline",
    read: "secondary",
} as const;

const CLASS_BY_STATUS = {
    unread: undefined,
    updated: "border-marker/50 bg-marker-soft text-marker",
    read: "text-muted-foreground",
} as const;

export function ReadStateBadge({
    readState,
    hideWhenRead = false,
}: {
    readState?: StoryReadStateSnapshot | null;
    hideWhenRead?: boolean;
}) {
    if (!readState || (readState.status === "read" && hideWhenRead)) {
        return null;
    }
    const { status } = readState;
    return (
        <Badge
            data-read-status={status}
            variant={VARIANT_BY_STATUS[status]}
            className={CLASS_BY_STATUS[status]}
        >
            {messages.readState.statuses[status]}
        </Badge>
    );
}
