import {
    workspaceLimits,
    type DeepReadErrorCode,
    type WorkspaceBindingTargetType,
    type WorkspaceChecklistItem,
    type WorkspaceFreshness,
    type WorkspaceGeneration,
    type WorkspaceInputBinding,
    type WorkspaceInputBindingInput,
    type WorkspaceKind,
} from "@cosmos/api-views";

import { messages } from "@/shared/copy/messages";

export type WorkspaceBindingDraft = {
    targetType: WorkspaceBindingTargetType;
    targetId: string;
    isPrimaryAnchor: boolean;
    targetTitle: string | null;
    targetAvailable: boolean;
};

export function workspaceKindLabel(kind: WorkspaceKind | "all"): string {
    return messages.workspaces.kinds[kind];
}

export function workspaceFreshnessLabel(freshness: WorkspaceFreshness): string {
    return messages.workspaces.freshness[freshness];
}

export function workspaceErrorMessage(code: DeepReadErrorCode | null | undefined): string {
    if (!code) {
        return messages.workspaces.generation.errors.generation_failed;
    }
    return messages.workspaces.generation.errors[code]
        ?? messages.workspaces.generation.errors.generation_failed;
}

export function isWorkspaceGenerationActive(
    generation: WorkspaceGeneration | null | undefined,
): boolean {
    return generation?.status === "queued" || generation?.status === "running";
}

export function toBindingDrafts(
    bindings: readonly WorkspaceInputBinding[],
): WorkspaceBindingDraft[] {
    return bindings.map((binding) => ({
        targetType: binding.targetType,
        targetId: binding.targetId,
        isPrimaryAnchor: binding.isPrimaryAnchor,
        targetTitle: binding.targetTitle,
        targetAvailable: binding.targetAvailable,
    }));
}

export function toBindingInputs(
    drafts: readonly WorkspaceBindingDraft[],
): WorkspaceInputBindingInput[] {
    return drafts.map((draft) => ({
        targetType: draft.targetType,
        targetId: draft.targetId,
        isPrimaryAnchor: draft.isPrimaryAnchor,
    }));
}

export function upsertBindingDraft(
    bindings: readonly WorkspaceBindingDraft[],
    next: WorkspaceBindingDraft,
): WorkspaceBindingDraft[] {
    const existingIndex = bindings.findIndex(
        (item) => item.targetType === next.targetType && item.targetId === next.targetId,
    );
    const makePrimary = next.isPrimaryAnchor === true;

    if (existingIndex >= 0) {
        return bindings.map((item, index) => {
            if (index === existingIndex) {
                return { ...next, isPrimaryAnchor: makePrimary };
            }
            return makePrimary ? { ...item, isPrimaryAnchor: false } : item;
        });
    }

    if (bindings.length >= workspaceLimits.maxBindings) {
        return [...bindings];
    }

    const base = makePrimary
        ? bindings.map((item) => ({ ...item, isPrimaryAnchor: false }))
        : [...bindings];

    return [...base, { ...next, isPrimaryAnchor: makePrimary }];
}

export function togglePrimaryAnchorDraft(
    bindings: readonly WorkspaceBindingDraft[],
    targetType: WorkspaceBindingTargetType,
    targetId: string,
): WorkspaceBindingDraft[] {
    const target = bindings.find(
        (item) => item.targetType === targetType && item.targetId === targetId,
    );
    if (!target) {
        return [...bindings];
    }
    const nextPrimary = !target.isPrimaryAnchor;
    return bindings.map((item) => {
        if (item.targetType === targetType && item.targetId === targetId) {
            return { ...item, isPrimaryAnchor: nextPrimary };
        }
        return nextPrimary ? { ...item, isPrimaryAnchor: false } : item;
    });
}

export function removeBindingDraft(
    bindings: readonly WorkspaceBindingDraft[],
    targetType: WorkspaceBindingTargetType,
    targetId: string,
): WorkspaceBindingDraft[] {
    return bindings.filter(
        (item) => !(item.targetType === targetType && item.targetId === targetId),
    );
}

export function bindingsEqual(
    drafts: readonly WorkspaceBindingDraft[],
    committed: readonly WorkspaceInputBinding[],
): boolean {
    if (drafts.length !== committed.length) {
        return false;
    }
    return drafts.every((draft, index) => {
        const other = committed[index];
        return other !== undefined
            && draft.targetType === other.targetType
            && draft.targetId === other.targetId
            && draft.isPrimaryAnchor === other.isPrimaryAnchor;
    });
}

export function toggleChecklistItem(
    items: readonly WorkspaceChecklistItem[],
    id: string,
    nowIso: string,
): WorkspaceChecklistItem[] {
    return items.map((item) => (
        item.id === id
            ? { ...item, done: !item.done, updatedAt: nowIso }
            : item
    ));
}

export function appendChecklistItem(
    items: readonly WorkspaceChecklistItem[],
    text: string,
    id: string,
    nowIso: string,
): WorkspaceChecklistItem[] {
    const normalized = text.trim().slice(0, workspaceLimits.maxChecklistTextLength);
    if (!normalized || items.length >= workspaceLimits.maxChecklistItems) {
        return [...items];
    }
    if (items.some((item) => item.id === id)) {
        return [...items];
    }
    return [
        ...items,
        {
            id,
            text: normalized,
            done: false,
            updatedAt: nowIso,
        },
    ];
}

export function removeChecklistItem(
    items: readonly WorkspaceChecklistItem[],
    id: string,
): WorkspaceChecklistItem[] {
    return items.filter((item) => item.id !== id);
}

export function checklistEqual(
    a: readonly WorkspaceChecklistItem[],
    b: readonly WorkspaceChecklistItem[],
): boolean {
    if (a.length !== b.length) {
        return false;
    }
    return a.every((item, index) => {
        const other = b[index];
        return other !== undefined
            && item.id === other.id
            && item.text === other.text
            && item.done === other.done;
    });
}

export function formatWorkspaceCostAmount(value: number): string {
    if (value > 0 && value < 0.00000001) {
        return "<0.00000001";
    }
    return value.toFixed(8).replace(/\.?0+$/, "") || "0";
}
