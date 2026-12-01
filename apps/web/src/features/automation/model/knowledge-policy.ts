import {
    knowledgePolicyLimits,
    type KnowledgePolicyTask,
    type SourceKnowledgePolicy,
} from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";

export type KnowledgePolicyFormValues = {
    enabled: boolean;
    task: KnowledgePolicyTask;
    maxStoriesPerRun: string;
    includeRevised: boolean;
};

export type KnowledgePolicyParseResult =
    | { ok: true; policy: SourceKnowledgePolicy }
    | { ok: false; message: string };

export function knowledgePolicyFormValues(
    policy: SourceKnowledgePolicy | null | undefined,
): KnowledgePolicyFormValues {
    return {
        enabled: policy?.enabled ?? false,
        task: policy?.task ?? "story.summarize",
        maxStoriesPerRun: String(
            policy?.maxStoriesPerRun ?? knowledgePolicyLimits.defaultMaxStoriesPerRun,
        ),
        includeRevised: policy?.includeRevised ?? false,
    };
}

export function parseKnowledgePolicyForm(
    values: KnowledgePolicyFormValues,
): KnowledgePolicyParseResult {
    const copy = messages.automation.knowledgePolicy;
    const trimmed = values.maxStoriesPerRun.trim();
    if (!/^\d+$/u.test(trimmed)) {
        return { ok: false, message: copy.invalidMaxStories };
    }
    const maxStoriesPerRun = Number.parseInt(trimmed, 10);
    if (
        !Number.isInteger(maxStoriesPerRun) ||
        maxStoriesPerRun < 1 ||
        maxStoriesPerRun > knowledgePolicyLimits.maxStoriesPerRun
    ) {
        return { ok: false, message: copy.invalidMaxStories };
    }

    return {
        ok: true,
        policy: {
            enabled: values.enabled,
            task: values.task,
            maxStoriesPerRun,
            includeRevised: values.includeRevised,
        },
    };
}

export function describeKnowledgePolicy(
    policy: SourceKnowledgePolicy | null | undefined,
): string {
    const copy = messages.automation.knowledgePolicy;
    if (!policy?.enabled) {
        return copy.off;
    }
    const taskLabel = copy.tasks[policy.task];
    return copy.summaryOn(taskLabel, policy.maxStoriesPerRun, policy.includeRevised);
}
