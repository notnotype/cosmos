import "reflect-metadata";
import { Body, Controller, Get, Inject, NotFoundException, Param, Patch, Post, Query } from "@nestjs/common";
import { mapDomainCommandError } from "../../../shared/http/index.js";
import type { OrganizeHttpPort } from "../ports/organize-http.port.js";
import {
    annotationTargetQueryPipe,
    batchMarkStoriesReadPipe,
    collectionItemPipe,
    createAnnotationPipe,
    createCollectionPipe,
    createLabelPipe,
    createSavedViewPipe,
    favoritePipe,
    labelAssignmentPipe,
    markStoryReadPipe,
    markStoryUnreadPipe,
    readStateListQueryPipe,
    updateAnnotationPipe,
    updateCollectionPipe,
    updateLabelPipe,
    updateSavedViewPipe,
    type AnnotationTargetQuery,
    type BatchMarkStoriesReadCommand,
    type CollectionItemCommand,
    type CreateAnnotationCommand,
    type CreateCollectionCommand,
    type CreateLabelCommand,
    type CreateSavedViewCommand,
    type FavoriteCommand,
    type LabelAssignmentCommand,
    type MarkStoryReadCommand,
    type MarkStoryUnreadCommand,
    type ReadStateListQuery,
    type UpdateAnnotationCommand,
    type UpdateCollectionCommand,
    type UpdateLabelCommand,
    type UpdateSavedViewCommand,
} from "../dto/organize.dto.js";

export const ORGANIZE_HTTP_PORT = "COSMOS_ORGANIZE_HTTP_PORT";

@Controller()
export class OrganizeController {
    constructor(
        @Inject(ORGANIZE_HTTP_PORT)
        private readonly organize: OrganizeHttpPort,
    ) {}

    @Get("labels")
    async listLabels() {
        return this.organize.listLabels();
    }

    @Get("labels/:labelId")
    async label(@Param("labelId") labelId: string) {
        const result = await this.organize.label(labelId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Label not found: ${labelId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("labels")
    async createLabel(@Body(createLabelPipe) parsed: CreateLabelCommand) {
        try {
            return await this.organize.createLabel({ name: parsed.name });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("labels/:labelId")
    async updateLabel(
        @Param("labelId") labelId: string,
        @Body(updateLabelPipe) parsed: UpdateLabelCommand,
    ) {
        try {
            return await this.organize.updateLabel({ labelId, name: parsed.name });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("labels/:labelId/removals")
    async deleteLabel(@Param("labelId") labelId: string) {
        try {
            await this.organize.deleteLabel(labelId);
            return { ok: true, id: labelId, action: "label.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("label-assignments")
    async attachLabel(@Body(labelAssignmentPipe) parsed: LabelAssignmentCommand) {
        try {
            await this.organize.attachLabel({
                labelId: parsed.labelId,
                targetType: parsed.targetType,
                targetId: parsed.targetId,
            });
            return { ok: true, id: parsed.labelId, action: "label.assigned" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("label-assignments/removals")
    async detachLabel(@Body(labelAssignmentPipe) parsed: LabelAssignmentCommand) {
        try {
            await this.organize.detachLabel({
                labelId: parsed.labelId,
                targetType: parsed.targetType,
                targetId: parsed.targetId,
            });
            return { ok: true, id: parsed.labelId, action: "label.unassigned" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("collections")
    async listCollections(@Query("storyId") storyId?: string) {
        return this.organize.listCollections(storyId ? { storyId } : {});
    }

    @Get("collections/:collectionId")
    async collection(@Param("collectionId") collectionId: string) {
        const result = await this.organize.collection(collectionId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Collection not found: ${collectionId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("collections")
    async createCollection(@Body(createCollectionPipe) parsed: CreateCollectionCommand) {
        try {
            return await this.organize.createCollection({
                name: parsed.name,
                description: parsed.description ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("collections/:collectionId")
    async updateCollection(
        @Param("collectionId") collectionId: string,
        @Body(updateCollectionPipe) parsed: UpdateCollectionCommand,
    ) {
        try {
            return await this.organize.updateCollection({
                collectionId,
                name: parsed.name,
                description: parsed.description ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("collections/:collectionId/removals")
    async deleteCollection(@Param("collectionId") collectionId: string) {
        try {
            await this.organize.deleteCollection(collectionId);
            return { ok: true, id: collectionId, action: "collection.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("collections/:collectionId/items")
    async addCollectionItem(
        @Param("collectionId") collectionId: string,
        @Body(collectionItemPipe) parsed: CollectionItemCommand,
    ) {
        try {
            await this.organize.addCollectionItem({
                collectionId,
                storyId: parsed.storyId,
            });
            return { ok: true, id: collectionId, action: "collection.item_added" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("collections/:collectionId/items/removals")
    async removeCollectionItem(
        @Param("collectionId") collectionId: string,
        @Body(collectionItemPipe) parsed: CollectionItemCommand,
    ) {
        try {
            await this.organize.removeCollectionItem({
                collectionId,
                storyId: parsed.storyId,
            });
            return { ok: true, id: collectionId, action: "collection.item_removed" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("favorites")
    async listFavorites() {
        return this.organize.listFavorites();
    }

    @Post("favorites")
    async setFavorite(@Body(favoritePipe) parsed: FavoriteCommand) {
        try {
            await this.organize.setFavorite({
                targetType: parsed.targetType,
                targetId: parsed.targetId,
            });
            return { ok: true, id: parsed.targetId, action: "favorite.set" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("favorites/removals")
    async unsetFavorite(@Body(favoritePipe) parsed: FavoriteCommand) {
        try {
            await this.organize.unsetFavorite({
                targetType: parsed.targetType,
                targetId: parsed.targetId,
            });
            return { ok: true, id: parsed.targetId, action: "favorite.unset" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("annotations")
    async listAnnotations(@Query(annotationTargetQueryPipe) parsed: AnnotationTargetQuery) {
        try {
            return await this.organize.listAnnotations({
                targetType: parsed.targetType,
                targetId: parsed.targetId,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("annotations")
    async createAnnotation(@Body(createAnnotationPipe) parsed: CreateAnnotationCommand) {
        try {
            return await this.organize.createAnnotation({
                targetType: parsed.targetType,
                targetId: parsed.targetId,
                body: parsed.body,
                quote: parsed.quote ?? null,
                evidence: parsed.evidence ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("annotations/:annotationId")
    async updateAnnotation(
        @Param("annotationId") annotationId: string,
        @Body(updateAnnotationPipe) parsed: UpdateAnnotationCommand,
    ) {
        try {
            return await this.organize.updateAnnotation({
                annotationId,
                body: parsed.body,
                quote: parsed.quote ?? null,
                evidence: parsed.evidence ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("annotations/:annotationId/removals")
    async deleteAnnotation(@Param("annotationId") annotationId: string) {
        try {
            await this.organize.deleteAnnotation(annotationId);
            return { ok: true, id: annotationId, action: "annotation.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("saved-views")
    async listSavedViews() {
        return this.organize.listSavedViews();
    }

    @Post("saved-views")
    async createSavedView(@Body(createSavedViewPipe) parsed: CreateSavedViewCommand) {
        try {
            return await this.organize.createSavedView({
                name: parsed.name,
                conditions: parsed.conditions,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Patch("saved-views/:savedViewId")
    async updateSavedView(
        @Param("savedViewId") savedViewId: string,
        @Body(updateSavedViewPipe) parsed: UpdateSavedViewCommand,
    ) {
        try {
            return await this.organize.updateSavedView({
                savedViewId,
                name: parsed.name,
                conditions: parsed.conditions,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("saved-views/:savedViewId/removals")
    async deleteSavedView(@Param("savedViewId") savedViewId: string) {
        try {
            await this.organize.deleteSavedView(savedViewId);
            return { ok: true, id: savedViewId, action: "saved_view.deleted" };
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("read-states")
    async listReadStates(@Query(readStateListQueryPipe) query: ReadStateListQuery) {
        try {
            if (query.storyIds !== undefined) {
                const storyIds = query.storyIds
                    .split(",")
                    .map((id) => id.trim())
                    .filter((id) => id.length > 0);
                return await this.organize.listReadStates({ storyIds });
            }
            return await this.organize.listReadStates({});
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("read-states")
    async markStoryRead(@Body(markStoryReadPipe) parsed: MarkStoryReadCommand) {
        try {
            return await this.organize.markStoryRead({
                storyId: parsed.storyId,
                revisionId: parsed.revisionId,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("read-states/removals")
    async markStoryUnread(@Body(markStoryUnreadPipe) parsed: MarkStoryUnreadCommand) {
        try {
            return await this.organize.markStoryUnread({
                storyId: parsed.storyId,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("read-states/batch")
    async batchMarkStoriesRead(@Body(batchMarkStoriesReadPipe) parsed: BatchMarkStoriesReadCommand) {
        try {
            return await this.organize.batchMarkStoriesRead({
                storyIds: parsed.storyIds,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }
}
