import { describe, expect, it } from "vitest";
import { workspaceLimits } from "@cosmos/api-views";

import {
    WORKSPACE_FILTER_OPTIONS,
    WORKSPACE_KIND_OPTIONS,
    appendChecklistItem,
    parseRefreshPolicyDraft,
    refreshPolicyDraftDirty,
    removeBindingDraft,
    removeChecklistItem,
    toRefreshPolicyDraft,
    toggleChecklistItem,
    togglePrimaryAnchorDraft,
    upsertBindingDraft,
    workspaceErrorMessage,
    workspaceFreshnessLabel,
    workspaceKindLabel,
    workspaceRefreshScheduleLabel,
    type WorkspaceBindingDraft,
} from "@/features/workspaces/model/workspace-helpers";
import { messages } from "@/shared/copy/messages";

const NOW = "2026-12-02T00:00:00.000Z";

function binding(
    targetType: WorkspaceBindingDraft["targetType"],
    targetId: string,
    isPrimaryAnchor = false,
): WorkspaceBindingDraft {
    return {
        targetType,
        targetId,
        isPrimaryAnchor,
        targetTitle: `${targetType}-${targetId}`,
        targetAvailable: true,
    };
}

describe("workspace-helpers", () => {
    it("maps workspace kind and freshness labels from messages", () => {
        expect(workspaceKindLabel("all")).toBe(messages.workspaces.kinds.all);
        expect(workspaceKindLabel("dossier")).toBe(messages.workspaces.kinds.dossier);
        expect(workspaceKindLabel("brief")).toBe(messages.workspaces.kinds.brief);
        expect(workspaceKindLabel("timeline")).toBe(messages.workspaces.kinds.timeline);
        expect(workspaceKindLabel("learning")).toBe(messages.workspaces.kinds.learning);
        expect(workspaceKindLabel("custom")).toBe(messages.workspaces.kinds.custom);
        expect(WORKSPACE_KIND_OPTIONS).toContain("custom");
        expect(WORKSPACE_FILTER_OPTIONS).toContain("custom");

        expect(workspaceFreshnessLabel("never_generated")).toBe(
            messages.workspaces.freshness.never_generated,
        );
        expect(workspaceFreshnessLabel("up_to_date")).toBe(
            messages.workspaces.freshness.up_to_date,
        );
        expect(workspaceFreshnessLabel("stale")).toBe(messages.workspaces.freshness.stale);
    });

    it("deduplicates bindings, enforces maxBindings, and keeps single primary anchor", () => {
        let list: WorkspaceBindingDraft[] = [
            binding("topic", "t-1", true),
            binding("story", "s-1", false),
        ];

        // Updating existing entry with primary=true clears previous primary
        list = upsertBindingDraft(list, binding("story", "s-1", true));
        expect(list).toHaveLength(2);
        expect(list.find((item) => item.targetId === "t-1")?.isPrimaryAnchor).toBe(false);
        expect(list.find((item) => item.targetId === "s-1")?.isPrimaryAnchor).toBe(true);

        // Adding new entry with primary=true clears existing primary
        list = upsertBindingDraft(list, binding("saved_view", "sv-1", true));
        expect(list).toHaveLength(3);
        expect(list.filter((item) => item.isPrimaryAnchor)).toHaveLength(1);
        expect(list[2]?.targetId).toBe("sv-1");

        // Capping at maxBindings = 20
        for (let i = 0; i < 25; i += 1) {
            list = upsertBindingDraft(list, binding("story", `extra-${i}`, false));
        }
        expect(list).toHaveLength(workspaceLimits.maxBindings);

        // Toggle primary anchor off and on
        list = togglePrimaryAnchorDraft(list, "saved_view", "sv-1");
        expect(list.filter((item) => item.isPrimaryAnchor)).toHaveLength(0);
        list = togglePrimaryAnchorDraft(list, "topic", "t-1");
        expect(list.find((item) => item.targetId === "t-1")?.isPrimaryAnchor).toBe(true);

        // Remove binding
        const removed = removeBindingDraft(list, "topic", "t-1");
        expect(removed).toHaveLength(workspaceLimits.maxBindings - 1);
        expect(removed.some((item) => item.targetId === "t-1")).toBe(false);
    });

    it("immutably appends, toggles, and removes checklist items within limits", () => {
        const initial = appendChecklistItem([], "  Read paper  ", "chk-1", NOW);
        expect(initial).toEqual([
            { id: "chk-1", text: "Read paper", done: false, updatedAt: NOW },
        ]);

        // Blank text ignored
        expect(appendChecklistItem(initial, "   ", "chk-2", NOW)).toHaveLength(1);

        // Toggle
        const toggled = toggleChecklistItem(initial, "chk-1", "2026-12-02T01:00:00.000Z");
        expect(toggled[0]?.done).toBe(true);
        expect(initial[0]?.done).toBe(false);

        // Text truncation and maxChecklistItems cap
        const longText = "x".repeat(workspaceLimits.maxChecklistTextLength + 50);
        let capped = appendChecklistItem(toggled, longText, "chk-long", NOW);
        expect(capped[1]?.text).toHaveLength(workspaceLimits.maxChecklistTextLength);

        for (let i = 0; i < workspaceLimits.maxChecklistItems + 10; i += 1) {
            capped = appendChecklistItem(capped, `item ${i}`, `chk-extra-${i}`, NOW);
        }
        expect(capped).toHaveLength(workspaceLimits.maxChecklistItems);

        // Remove
        const afterRemove = removeChecklistItem(initial, "chk-1");
        expect(afterRemove).toHaveLength(0);
    });

    it("maps error codes to safe localized copy", () => {
        expect(workspaceErrorMessage("timeout")).toBe(
            messages.workspaces.generation.errors.timeout,
        );
        expect(workspaceErrorMessage("malformed_payload")).toBe(
            messages.workspaces.generation.errors.malformed_payload,
        );
        expect(workspaceErrorMessage(null)).toBe(
            messages.workspaces.generation.errors.generation_failed,
        );
    });

    it("converts refresh policy to and from form drafts with validation", () => {
        expect(toRefreshPolicyDraft(null)).toEqual({
            enabled: false,
            intervalMinutes: "1440",
            onlyWhenStale: true,
        });

        expect(toRefreshPolicyDraft({
            enabled: true,
            intervalMs: 360 * 60_000,
            onlyWhenStale: false,
        })).toEqual({
            enabled: true,
            intervalMinutes: "360",
            onlyWhenStale: false,
        });

        // Disabled untouched draft stays null when committed is null
        expect(parseRefreshPolicyDraft(toRefreshPolicyDraft(null), null)).toEqual({
            ok: true,
            value: null,
        });

        // Preserves sub-minute API intervalMs when untouched
        const subMinuteCommitted = {
            enabled: true,
            intervalMs: 15_000,
            onlyWhenStale: true,
        };
        const untouchedSubMinute = toRefreshPolicyDraft(subMinuteCommitted);
        expect(refreshPolicyDraftDirty(untouchedSubMinute, subMinuteCommitted)).toBe(false);
        expect(parseRefreshPolicyDraft(untouchedSubMinute, subMinuteCommitted)).toEqual({
            ok: true,
            value: subMinuteCommitted,
        });

        // Validates enabled interval bounds and integer format
        expect(parseRefreshPolicyDraft(
            { enabled: true, intervalMinutes: "60", onlyWhenStale: true },
            null,
        )).toEqual({
            ok: true,
            value: { enabled: true, intervalMs: 60 * 60_000, onlyWhenStale: true },
        });

        expect(parseRefreshPolicyDraft(
            { enabled: true, intervalMinutes: "0", onlyWhenStale: true },
            null,
        )).toEqual({
            ok: false,
            error: messages.workspaces.refreshPolicy.intervalInvalid,
        });
        expect(parseRefreshPolicyDraft(
            { enabled: true, intervalMinutes: "44641", onlyWhenStale: true },
            null,
        )).toEqual({
            ok: false,
            error: messages.workspaces.refreshPolicy.intervalInvalid,
        });
        expect(parseRefreshPolicyDraft(
            { enabled: true, intervalMinutes: "12.5", onlyWhenStale: true },
            null,
        )).toEqual({
            ok: false,
            error: messages.workspaces.refreshPolicy.intervalInvalid,
        });
        expect(parseRefreshPolicyDraft(
            { enabled: true, intervalMinutes: "abc", onlyWhenStale: true },
            null,
        )).toEqual({
            ok: false,
            error: messages.workspaces.refreshPolicy.intervalInvalid,
        });

        // Disabling an existing policy keeps interval (valid draft or fallback committed)
        expect(parseRefreshPolicyDraft(
            { enabled: false, intervalMinutes: "720", onlyWhenStale: false },
            { enabled: true, intervalMs: 360 * 60_000, onlyWhenStale: true },
        )).toEqual({
            ok: true,
            value: { enabled: false, intervalMs: 720 * 60_000, onlyWhenStale: false },
        });
        expect(parseRefreshPolicyDraft(
            { enabled: false, intervalMinutes: "bad", onlyWhenStale: true },
            { enabled: true, intervalMs: 360 * 60_000, onlyWhenStale: true },
        )).toEqual({
            ok: true,
            value: { enabled: false, intervalMs: 360 * 60_000, onlyWhenStale: true },
        });
    });

    it("tracks dirty state and formats schedule badge labels", () => {
        const committed = {
            enabled: true,
            intervalMs: 6 * 60 * 60_000,
            onlyWhenStale: true,
        };
        expect(refreshPolicyDraftDirty(
            { enabled: true, intervalMinutes: "360", onlyWhenStale: true },
            committed,
        )).toBe(false);
        expect(refreshPolicyDraftDirty(
            { enabled: false, intervalMinutes: "360", onlyWhenStale: true },
            committed,
        )).toBe(true);
        expect(refreshPolicyDraftDirty(
            { enabled: true, intervalMinutes: "720", onlyWhenStale: true },
            committed,
        )).toBe(true);
        expect(refreshPolicyDraftDirty(
            { enabled: true, intervalMinutes: "360", onlyWhenStale: false },
            committed,
        )).toBe(true);

        expect(workspaceRefreshScheduleLabel(null)).toBeNull();
        expect(workspaceRefreshScheduleLabel({
            enabled: false,
            intervalMs: 60 * 60_000,
            onlyWhenStale: true,
        })).toBeNull();
        expect(workspaceRefreshScheduleLabel({
            enabled: true,
            intervalMs: 2 * 24 * 60 * 60_000,
            onlyWhenStale: true,
        })).toBe(
            messages.workspaces.refreshPolicy.badgeStaleOnly(
                messages.workspaces.refreshPolicy.intervalDays(2),
            ),
        );
        expect(workspaceRefreshScheduleLabel({
            enabled: true,
            intervalMs: 6 * 60 * 60_000,
            onlyWhenStale: false,
        })).toBe(
            messages.workspaces.refreshPolicy.badgeAlways(
                messages.workspaces.refreshPolicy.intervalHours(6),
            ),
        );
        expect(workspaceRefreshScheduleLabel({
            enabled: true,
            intervalMs: 45 * 60_000,
            onlyWhenStale: true,
        })).toBe(
            messages.workspaces.refreshPolicy.badgeStaleOnly(
                messages.workspaces.refreshPolicy.intervalMinutes(45),
            ),
        );
    });
});
