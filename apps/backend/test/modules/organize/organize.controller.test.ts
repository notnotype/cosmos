import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    AnnotationNotFoundError,
    CollectionNotFoundError,
    LabelConflictError,
    LabelNotFoundError,
    SavedViewNotFoundError,
    StoryNotFoundError,
} from "@cosmos/backend";
import { OrganizeController } from "../../../src/modules/organize/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function makeController(port: Record<string, unknown>) {
    return withPipes(new OrganizeController(port as never));
}

describe("OrganizeController labels, collections, favorites, annotations and saved views", () => {
    it("creates and renames labels and maps 409/404/400", async () => {
        const repo = {
            createLabel: vi.fn().mockResolvedValue({
                id: "label-a", name: "AI", assignedCount: 0,
                createdAt: "2026-09-08T00:00:00.000Z", updatedAt: "2026-09-08T00:00:00.000Z",
            }),
            updateLabel: vi.fn().mockResolvedValue({
                id: "label-a", name: "人工智能", assignedCount: 3,
                createdAt: "2026-09-08T00:00:00.000Z", updatedAt: "2026-09-08T01:00:00.000Z",
            }),
        };
        const ctrl = makeController(repo);
        await expect(ctrl.createLabel({ name: "AI" } as never)).resolves.toMatchObject({ id: "label-a", name: "AI" });
        await expect(ctrl.updateLabel("label-a", { name: " 人工智能 " } as never))
            .resolves.toMatchObject({ id: "label-a", name: "人工智能", assignedCount: 3 });
        expect(repo.updateLabel).toHaveBeenCalledWith({ labelId: "label-a", name: "人工智能" });

        await expect(makeController({ updateLabel: vi.fn().mockRejectedValue(new LabelConflictError("AI")) })
            .updateLabel("label-a", { name: "AI" } as never)).rejects.toBeInstanceOf(ConflictException);
        await expect(makeController({ updateLabel: vi.fn().mockRejectedValue(new LabelNotFoundError("missing")) })
            .updateLabel("missing", { name: "AI" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ updateLabel: vi.fn() }).updateLabel("label-a", { name: "   " } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it("handles assignments, collections, favorites and rejects malformed commands", async () => {
        const repo = {
            attachLabel: vi.fn().mockResolvedValue(undefined),
            detachLabel: vi.fn().mockResolvedValue(undefined),
            addCollectionItem: vi.fn().mockResolvedValue(undefined),
            removeCollectionItem: vi.fn().mockResolvedValue(undefined),
            setFavorite: vi.fn().mockResolvedValue(undefined),
            unsetFavorite: vi.fn().mockResolvedValue(undefined),
            deleteLabel: vi.fn().mockResolvedValue(undefined),
            listCollections: vi.fn().mockResolvedValue({ items: [] }),
        };
        const ctrl = makeController(repo);
        await expect(ctrl.attachLabel({ labelId: "label-a", targetType: "story", targetId: "story-a" } as never))
            .resolves.toMatchObject({ ok: true, action: "label.assigned" });
        await expect(ctrl.detachLabel({ labelId: "label-a", targetType: "story", targetId: "story-a" } as never))
            .resolves.toMatchObject({ action: "label.unassigned" });
        await expect(ctrl.addCollectionItem("collection-a", { storyId: "story-a" } as never))
            .resolves.toMatchObject({ action: "collection.item_added" });
        await expect(ctrl.removeCollectionItem("collection-a", { storyId: "story-a" } as never))
            .resolves.toMatchObject({ action: "collection.item_removed" });
        await expect(ctrl.setFavorite({ targetType: "story", targetId: "story-a" } as never))
            .resolves.toMatchObject({ action: "favorite.set" });
        await expect(ctrl.unsetFavorite({ targetType: "story", targetId: "story-a" } as never))
            .resolves.toMatchObject({ action: "favorite.unset" });
        await expect(ctrl.deleteLabel("label-a")).resolves.toMatchObject({ ok: true, action: "label.deleted" });

        await expect(makeController({ deleteLabel: vi.fn().mockRejectedValue(new LabelNotFoundError("m")) }).deleteLabel("m"))
            .rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ deleteCollection: vi.fn().mockRejectedValue(new CollectionNotFoundError("m")) }).deleteCollection("m"))
            .rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ attachLabel: vi.fn().mockRejectedValue(new StoryNotFoundError("m")) })
            .attachLabel({ labelId: "label-a", targetType: "story", targetId: "m" } as never)).rejects.toBeInstanceOf(NotFoundException);

        const badCtrl = makeController({ createLabel: vi.fn(), setFavorite: vi.fn() });
        await expect(badCtrl.createLabel({} as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(badCtrl.setFavorite({ targetType: "story", targetId: 42 } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(badCtrl.attachLabel({ labelId: "label-a", targetType: "workspace", targetId: "story-a" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it("handles annotations and saved views CRUD with error mapping", async () => {
        const annotation = {
            id: "annotation-a", targetType: "story", targetId: "story-a", targetRevisionId: "rev-s-1",
            quote: null, body: "备注", evidence: null, actor: "user",
            createdAt: "2026-09-08T00:00:00.000Z", updatedAt: "2026-09-08T00:00:00.000Z",
        };
        const annCtrl = makeController({
            createAnnotation: vi.fn().mockResolvedValue(annotation),
            updateAnnotation: vi.fn().mockResolvedValue({ ...annotation, body: "改后" }),
            deleteAnnotation: vi.fn().mockResolvedValue(undefined),
            listAnnotations: vi.fn().mockResolvedValue({ items: [annotation] }),
        });
        await expect(annCtrl.listAnnotations({ targetType: "story", targetId: "story-a" } as never))
            .resolves.toMatchObject({ items: [expect.objectContaining({ id: "annotation-a" })] });
        await expect(annCtrl.createAnnotation({ targetType: "story", targetId: "story-a", body: "备注", actor: "user" } as never))
            .resolves.toMatchObject({ id: "annotation-a" });
        await expect(annCtrl.updateAnnotation("annotation-a", { body: "改后" } as never)).resolves.toMatchObject({ body: "改后" });
        await expect(annCtrl.deleteAnnotation("annotation-a")).resolves.toMatchObject({ ok: true, action: "annotation.deleted" });
        await expect(makeController({ updateAnnotation: vi.fn().mockRejectedValue(new AnnotationNotFoundError("m")) })
            .updateAnnotation("m", { body: "x" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ createAnnotation: vi.fn() })
            .createAnnotation({ targetType: "workspace", targetId: "story-a", body: "x" } as never)).rejects.toBeInstanceOf(BadRequestException);

        const view = {
            id: "saved-view-a", name: "AI 关注", text: null, sourceId: null,
            publishedAfter: null, publishedBefore: null, labelIds: ["label-a"], topicIds: [],
            createdAt: "2026-09-08T00:00:00.000Z", updatedAt: "2026-09-08T00:00:00.000Z",
        };
        const viewCtrl = makeController({
            listSavedViews: vi.fn().mockResolvedValue({ items: [view] }),
            createSavedView: vi.fn().mockResolvedValue(view),
            updateSavedView: vi.fn().mockResolvedValue({ ...view, name: "改" }),
            deleteSavedView: vi.fn().mockResolvedValue(undefined),
        });
        await expect(viewCtrl.listSavedViews()).resolves.toMatchObject({ items: [expect.objectContaining({ id: "saved-view-a" })] });
        await expect(viewCtrl.createSavedView({ name: "AI 关注", conditions: { labelIds: ["label-a"] } } as never))
            .resolves.toMatchObject({ id: "saved-view-a" });
        await expect(viewCtrl.updateSavedView("saved-view-a", { name: "改", conditions: {} } as never)).resolves.toMatchObject({ name: "改" });
        await expect(viewCtrl.deleteSavedView("saved-view-a")).resolves.toMatchObject({ ok: true, action: "saved_view.deleted" });
        await expect(makeController({ updateSavedView: vi.fn().mockRejectedValue(new SavedViewNotFoundError("m")) })
            .updateSavedView("m", { name: "x", conditions: {} } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ createSavedView: vi.fn() }).createSavedView({ name: "", conditions: {} } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });

    it("handles read-state list, mark-read, mark-unread, batch and maps 404/400", async () => {
        const readSnapshot = {
            storyId: "story-a",
            status: "read" as const,
            lastSeenRevisionId: "rev-a-1",
            updatedSinceLastSeen: false,
            lastSeenAt: "2026-12-02T00:00:00.000Z",
        };
        const unreadSnapshot = {
            storyId: "story-a",
            status: "unread" as const,
            lastSeenRevisionId: null,
            updatedSinceLastSeen: false,
            lastSeenAt: null,
        };
        const repo = {
            listReadStates: vi.fn().mockResolvedValue({ items: [readSnapshot] }),
            markStoryRead: vi.fn().mockResolvedValue(readSnapshot),
            markStoryUnread: vi.fn().mockResolvedValue(unreadSnapshot),
            batchMarkStoriesRead: vi.fn().mockResolvedValue({ items: [readSnapshot], updatedCount: 1 }),
        };
        const ctrl = makeController(repo);

        await expect(ctrl.listReadStates({ storyIds: "story-a, story-b" } as never))
            .resolves.toEqual({ items: [readSnapshot] });
        expect(repo.listReadStates).toHaveBeenCalledWith({ storyIds: ["story-a", "story-b"] });

        await expect(ctrl.listReadStates({} as never))
            .resolves.toEqual({ items: [readSnapshot] });
        expect(repo.listReadStates).toHaveBeenLastCalledWith({});

        await expect(ctrl.markStoryRead({ storyId: "story-a", revisionId: "rev-a-1" } as never))
            .resolves.toEqual(readSnapshot);
        expect(repo.markStoryRead).toHaveBeenCalledWith({ storyId: "story-a", revisionId: "rev-a-1" });

        await expect(ctrl.markStoryUnread({ storyId: "story-a" } as never))
            .resolves.toEqual(unreadSnapshot);
        expect(repo.markStoryUnread).toHaveBeenCalledWith({ storyId: "story-a" });

        await expect(ctrl.batchMarkStoriesRead({ storyIds: ["story-a", "story-b"] } as never))
            .resolves.toEqual({ items: [readSnapshot], updatedCount: 1 });
        expect(repo.batchMarkStoriesRead).toHaveBeenCalledWith({ storyIds: ["story-a", "story-b"] });

        await expect(makeController({ markStoryRead: vi.fn().mockRejectedValue(new StoryNotFoundError("m")) })
            .markStoryRead({ storyId: "m" } as never)).rejects.toBeInstanceOf(NotFoundException);
        await expect(makeController({ markStoryUnread: vi.fn().mockRejectedValue(new StoryNotFoundError("m")) })
            .markStoryUnread({ storyId: "m" } as never)).rejects.toBeInstanceOf(NotFoundException);

        const validationErr = Object.assign(new Error("Story has no current revision: story-a"), {
            code: "validation" as const,
        });
        await expect(makeController({ markStoryRead: vi.fn().mockRejectedValue(validationErr) })
            .markStoryRead({ storyId: "story-a" } as never)).rejects.toBeInstanceOf(BadRequestException);

        const badCtrl = makeController({
            markStoryRead: vi.fn(),
            markStoryUnread: vi.fn(),
            batchMarkStoriesRead: vi.fn(),
        });
        await expect(badCtrl.markStoryRead({ storyId: "   " } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(badCtrl.markStoryUnread({ storyId: "" } as never)).rejects.toBeInstanceOf(BadRequestException);
        await expect(badCtrl.batchMarkStoriesRead({ storyIds: [] } as never)).rejects.toBeInstanceOf(BadRequestException);
    });
});
