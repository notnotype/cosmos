import type {
    TopicSummary,
} from "@cosmos/contracts";
import { type Dispatch, type SetStateAction } from "react";
import {
    TopicMemberRole,
} from "@cosmos/contracts";
import {
    Button,
} from "@/shared/ui/button";
import {
    ROLE_OPTIONS,
} from "@/features/topics";

type Props = {
    busy: boolean;
    joinRole: TopicMemberRole;
    joinTopicId: string;
    setJoinRole: Dispatch<SetStateAction<TopicMemberRole>>;
    setJoinTopicId: Dispatch<SetStateAction<string>>;
    submitJoinTopic: () => Promise<void>;
    topics?: readonly TopicSummary[];
};

export function StoryTopicSection({
    busy,
    joinRole,
    joinTopicId,
    setJoinRole,
    setJoinTopicId,
    submitJoinTopic,
    topics = [],
}: Props) {
    return (
        <>
            {topics && topics.length > 0 && (
                <section
                    aria-label="加入 Topic"
                    className="grid gap-3"
                >
                    <h3 className="font-medium">加入 Topic</h3>
                    <div className="flex flex-wrap items-center gap-2">
                        <select
                            aria-label="选择 Topic"
                            value={joinTopicId}
                            disabled={busy}
                            className="rounded-sm border bg-card px-2 py-1 text-sm"
                            onChange={(event) => setJoinTopicId(event.target.value)}
                        >
                            <option value="">选择 Topic…</option>
                            {topics.map((item) => (
                                <option key={item.id} value={item.id}>
                                    {item.title}
                                </option>
                            ))}
                        </select>
                        <select
                            aria-label="加入角色"
                            value={joinRole}
                            disabled={busy}
                            className="rounded-sm border bg-card px-2 py-1 text-sm"
                            onChange={(event) => {
                                setJoinRole(event.target.value as TopicMemberRole);
                            }}
                        >
                            {ROLE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                        <Button
                            variant="outline"
                            disabled={busy || !joinTopicId}
                            onClick={() => void submitJoinTopic()}
                        >
                            加入
                        </Button>
                    </div>
                </section>
            )}
        </>
    );
}
