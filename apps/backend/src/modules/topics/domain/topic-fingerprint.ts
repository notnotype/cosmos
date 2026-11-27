import { hashValue } from "../../../shared/primitives/index.js";

export interface TopicRevisionContent {
    title: string;
    purpose: string;
    scope: string | null;
}

export function fingerprintTopicRevision(input: TopicRevisionContent): string {
    return hashValue(JSON.stringify({
        title: input.title,
        purpose: input.purpose,
        scope: input.scope,
    }));
}
