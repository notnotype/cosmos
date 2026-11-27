import { StorySubtypeInvalidError } from "../../../shared/primitives/index.js";
import type { StoryKind } from "./story-subtypes.js";
import { checkStorySubtype } from "./story-subtypes.js";

export function assertStorySubtype(kind: StoryKind, subtype: string | null): void {
    const check = checkStorySubtype(kind, subtype);
    if (check.ok) return;
    switch (check.reason) {
        case "empty":
            throw new StorySubtypeInvalidError("Story subtype must not be empty.");
        case "unregistered":
            throw new StorySubtypeInvalidError(`Unknown Story subtype: ${subtype}`);
        case "kind_mismatch":
            throw new StorySubtypeInvalidError(
                `Story subtype ${subtype} belongs to ${check.registration?.kind ?? "another kind"}, not ${kind}.`,
            );
        case "not_active":
            throw new StorySubtypeInvalidError(
                `Story subtype ${subtype} is ${check.registration?.status ?? "inactive"} and cannot be assigned.`,
            );
    }
}
