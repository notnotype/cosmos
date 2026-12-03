import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { StoryReadStateSnapshot } from "@cosmos/api-views";

import { storyLabFixture } from "@/lab/fixtures/story";
import { StoryEditPanel } from "@/features/story/view/story-edit-panel";
import { StoryMarkingSection } from "@/features/story/view/story-panel/story-marking";
import { messages } from "@/shared/copy/messages";

function readState(status: StoryReadStateSnapshot["status"]): StoryReadStateSnapshot {
    return {
        storyId: "story-fixture",
        status,
        lastSeenRevisionId: status === "unread" ? null : status === "read" ? "rev-current" : "rev-prev",
        updatedSinceLastSeen: status === "updated",
        lastSeenAt: status === "unread" ? null : "2026-12-01T00:00:00.000Z",
    };
}

describe("story read state controls", () => {
    it.each([
        ["unread", messages.readState.actions.markRead],
        ["updated", messages.readState.actions.markCurrentRead],
        ["read", messages.readState.actions.markUnread],
    ] as const)("renders %s toggle label in StoryMarkingSection", (status, expectedLabel) => {
        const story = {
            ...storyLabFixture("revision", "Fixture Story", "Body"),
            readState: readState(status),
        };
        const html = renderToStaticMarkup(createElement(StoryMarkingSection, {
            story,
            busy: false,
            submitAttachLabel: vi.fn(async () => undefined),
            submitDetachLabel: vi.fn(async () => undefined),
            submitToggleCollection: vi.fn(async () => undefined),
            submitCreateAnnotation: vi.fn(async () => undefined),
            submitUpdateAnnotation: vi.fn(async () => undefined),
            submitDeleteAnnotation: vi.fn(async () => undefined),
            submitToggleReadState: vi.fn(async () => undefined),
        }));
        expect(html).toContain(`data-testid="story-toggle-read-state"`);
        expect(html).toContain(expectedLabel);
    });

    it("disables and shows marking label when togglingReadState is true", () => {
        const story = {
            ...storyLabFixture("revision", "Fixture Story", "Body"),
            readState: readState("read"),
        };
        const html = renderToStaticMarkup(createElement(StoryEditPanel, {
            story,
            onUpdateStoryRevision: vi.fn(async () => undefined),
            onMergeStory: vi.fn(async () => undefined),
            onSearchMergeTargets: vi.fn(async () => []),
            submitToggleReadState: vi.fn(async () => undefined),
            togglingReadState: true,
        }));
        expect(html).toContain(`data-testid="story-toggle-read-state"`);
        expect(html).toContain(messages.readState.actions.marking);
        expect(html).toContain('disabled=""');
    });
});
