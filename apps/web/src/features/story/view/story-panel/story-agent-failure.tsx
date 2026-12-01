import type { StoryAgentGeneration } from "@cosmos/api-views";
import Link from "next/link";
import { Button } from "@/shared/ui/button";
import { messages } from "@/shared/copy/messages";
import { storyAgentErrorCopy } from "@/features/story/model/story-agent-error";

const copy = messages.reading.candidates;

export function StoryAgentGenerationNotice({
    generation,
    canRecover,
    recovering,
    onRecover,
    canCancel = false,
    cancelling = false,
    onCancel,
}: {
    generation: StoryAgentGeneration;
    canRecover: boolean;
    recovering: boolean;
    onRecover: () => void;
    canCancel?: boolean;
    cancelling?: boolean;
    onCancel?: () => void;
}) {
    if (generation.status !== "failed") {
        const showCancel = (generation.status === "queued" || generation.status === "running")
            && canCancel && onCancel !== undefined;
        return <div className="flex flex-wrap items-center gap-2 text-sm">
            <p role="status" className="[overflow-wrap:anywhere]">{copy.generationStatuses[generation.status]}</p>
            {showCancel && <Button type="button" variant="outline" size="sm" disabled={cancelling} onClick={onCancel}>
                {cancelling ? copy.cancelling : copy.cancel}
            </Button>}
        </div>;
    }
    return <StoryAgentFailure
        errorCode={generation.errorCode}
        canRecover={canRecover}
        recovering={recovering}
        onRecover={onRecover}
    />;
}

type StoryAgentFailureProps = {
    errorCode: unknown;
    /** 调用方已持有面向用户的文案时（如入队结果未知），直接展示它，不再套错误码模板。 */
    message?: string;
    canRecover: boolean;
    recovering: boolean;
    onRecover: () => void;
};

export function StoryAgentFailure({ errorCode, message, canRecover, recovering, onRecover }: StoryAgentFailureProps) {
    return <div role="alert" className="space-y-2 text-sm">
        <p>{message ?? storyAgentErrorCopy(errorCode)}</p>
        <Link className="underline underline-offset-2" href="/settings#story-agent-settings">{copy.timeoutSettings}</Link>
        {canRecover && <Button variant="outline" size="sm" disabled={recovering} onClick={onRecover}>{copy.recover}</Button>}
    </div>;
}
