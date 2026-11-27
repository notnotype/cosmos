import "reflect-metadata";
import { Body, Controller, Get, Inject, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { clampLimit, mapDomainCommandError } from "../../../shared/http/index.js";
import type { EntitiesHttpPort } from "../ports/entities-http.port.js";
import {
    addEntityAliasPipe,
    createEntityPipe,
    createEntityRelationPipe,
    linkStoryEntityPipe,
    removeEntityAliasPipe,
    removeEntityRelationPipe,
    unlinkStoryEntityPipe,
    updateEntityPipe,
    type AddEntityAliasCommand,
    type CreateEntityCommand,
    type CreateEntityRelationCommand,
    type LinkStoryEntityCommand,
    type RemoveEntityAliasCommand,
    type RemoveEntityRelationCommand,
    type UnlinkStoryEntityCommand,
    type UpdateEntityCommand,
} from "../dto/entities.dto.js";

export const ENTITIES_HTTP_PORT = "COSMOS_ENTITIES_HTTP_PORT";

@Controller()
export class EntitiesController {
    constructor(
        @Inject(ENTITIES_HTTP_PORT)
        private readonly entities: EntitiesHttpPort,
    ) {}

    @Get("entities")
    async listEntities(@Query("cursor") cursor?: string, @Query("limit") limit?: string) {
        return this.entities.listEntities({
            cursor,
            limit: clampLimit(limit),
        });
    }

    @Get("entities/:entityId")
    async entity(@Param("entityId") entityId: string) {
        const result = await this.entities.entity(entityId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Entity not found: ${entityId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("entities")
    async createEntity(@Body(createEntityPipe) parsed: CreateEntityCommand) {
        try {
            return await this.entities.createEntity({
                name: parsed.name,
                type: parsed.type,
                alias: parsed.alias ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entities/:entityId/revisions")
    async updateEntity(
        @Param("entityId") entityId: string,
        @Body(updateEntityPipe) parsed: UpdateEntityCommand,
    ) {
        try {
            return await this.entities.updateEntity({
                entityId,
                baseRevisionId: parsed.baseRevisionId,
                name: parsed.name,
                type: parsed.type,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entities/:entityId/aliases")
    async addEntityAlias(
        @Param("entityId") entityId: string,
        @Body(addEntityAliasPipe) parsed: AddEntityAliasCommand,
    ) {
        try {
            return await this.entities.addEntityAlias({
                entityId,
                name: parsed.name,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entities/:entityId/alias-removals")
    async removeEntityAlias(
        @Param("entityId") entityId: string,
        @Body(removeEntityAliasPipe) parsed: RemoveEntityAliasCommand,
    ) {
        try {
            return await this.entities.removeEntityAlias({
                entityId,
                name: parsed.name,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("story-entity-links")
    async linkStoryEntity(@Body(linkStoryEntityPipe) parsed: LinkStoryEntityCommand) {
        try {
            return await this.entities.linkStoryEntity({
                storyId: parsed.storyId,
                entityId: parsed.entityId,
                producer: parsed.producer ?? null,
                producerVersion: parsed.producerVersion ?? null,
                confidence: parsed.confidence ?? null,
                evidence: parsed.evidence ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("story-entity-links/removals")
    async unlinkStoryEntity(@Body(unlinkStoryEntityPipe) parsed: UnlinkStoryEntityCommand) {
        try {
            return await this.entities.unlinkStoryEntity({
                storyId: parsed.storyId,
                entityId: parsed.entityId,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entity-relations")
    async createEntityRelation(@Body(createEntityRelationPipe) parsed: CreateEntityRelationCommand) {
        try {
            return await this.entities.createEntityRelation({
                fromEntityId: parsed.fromEntityId,
                toEntityId: parsed.toEntityId,
                relationType: parsed.relationType,
                producer: parsed.producer ?? null,
                producerVersion: parsed.producerVersion ?? null,
                confidence: parsed.confidence ?? null,
                evidence: parsed.evidence ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entity-relations/removals")
    async removeEntityRelation(@Body(removeEntityRelationPipe) parsed: RemoveEntityRelationCommand) {
        try {
            return await this.entities.removeEntityRelation({
                fromEntityId: parsed.fromEntityId,
                toEntityId: parsed.toEntityId,
                relationType: parsed.relationType,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }
}
