import type { EntityDetail, StoryDetail } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    EntityNotFoundError,
    EntityRelationConflictError,
    StoryNotFoundError,
    entityRelationTypes,
    type EntityRelationType,
} from "../../../shared/primitives/index.js";
import { requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import { appendDomainEventRaw, type DomainEventWriterPort } from "../../workflow/index.js";
import type {
    EntityLinkProvenanceInput,
    EntityStoryReaderPort,
    StoryEntityLinkWriterPort,
} from "../ports/entities.port.js";
import type { PrismaEntitiesAdapter } from "./entities-adapter.js";

export class PrismaEntityLinksAdapter implements StoryEntityLinkWriterPort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly entities: PrismaEntitiesAdapter,
        private readonly storyReader: EntityStoryReaderPort,
    ) {}

    async linkStoryEntity(input: {
        storyId: string;
        entityId: string;
        producer?: string | null;
        producerVersion?: string | null;
        confidence?: number | null;
        evidence?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.entityId },
            select: { id: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.entityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.storyEntity.findUnique({
                where: {
                    storyId_entityId: {
                        storyId: canonicalStoryId,
                        entityId: input.entityId,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                return;
            }
            const producer = input.producer?.trim() || "human";
            await tx.storyEntity.create({
                data: {
                    storyId: canonicalStoryId,
                    entityId: input.entityId,
                    producer,
                    producerVersion: input.producerVersion ?? null,
                    confidence: input.confidence ?? 1,
                    evidence: input.evidence ?? null,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.story_linked.v1",
                aggregateType: "Entity",
                aggregateId: input.entityId,
                payload: {
                    entityId: input.entityId,
                    storyId: canonicalStoryId,
                    producer,
                    confidence: input.confidence ?? 1,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.entities.toEntityDetail(input.entityId);
    }

    async unlinkStoryEntity(input: {
        storyId: string;
        entityId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.entityId },
            select: { id: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.entityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.storyEntity.findUnique({
                where: {
                    storyId_entityId: {
                        storyId: canonicalStoryId,
                        entityId: input.entityId,
                    },
                },
                select: { id: true },
            });
            if (!existing) {
                return;
            }
            await tx.storyEntity.delete({
                where: { id: existing.id },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.story_unlinked.v1",
                aggregateType: "Entity",
                aggregateId: input.entityId,
                payload: {
                    entityId: input.entityId,
                    storyId: canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.entities.toEntityDetail(input.entityId);
    }


    async createEntityRelation(input: {
        fromEntityId: string;
        toEntityId: string;
        relationType: EntityRelationType;
        producer?: string | null;
        producerVersion?: string | null;
        confidence?: number | null;
        evidence?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        if (!(entityRelationTypes as readonly string[]).includes(input.relationType)) {
            throw new EntityRelationConflictError(`Unknown relation type: ${input.relationType}`);
        }
        if (input.fromEntityId === input.toEntityId) {
            throw new EntityRelationConflictError(
                `Entity relation must be between distinct entities: ${input.fromEntityId}`,
            );
        }
        const entities = await this.prisma.entity.findMany({
            where: { id: { in: [input.fromEntityId, input.toEntityId] } },
            select: { id: true },
        });
        if (entities.length !== 2) {
            const found = new Set(entities.map((entity) => entity.id));
            const missing = [input.fromEntityId, input.toEntityId]
                .find((id) => !found.has(id))!;
            throw new EntityNotFoundError(missing);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entityRelation.findUnique({
                where: {
                    fromEntityId_toEntityId_relationType: {
                        fromEntityId: input.fromEntityId,
                        toEntityId: input.toEntityId,
                        relationType: input.relationType,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                return;
            }
            const producer = input.producer?.trim() || "human";
            await tx.entityRelation.create({
                data: {
                    fromEntityId: input.fromEntityId,
                    toEntityId: input.toEntityId,
                    relationType: input.relationType,
                    producer,
                    producerVersion: input.producerVersion ?? null,
                    confidence: input.confidence ?? 1,
                    evidence: input.evidence ?? null,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.relation_created.v1",
                aggregateType: "Entity",
                aggregateId: input.fromEntityId,
                payload: {
                    fromEntityId: input.fromEntityId,
                    toEntityId: input.toEntityId,
                    relationType: input.relationType,
                    producer,
                    confidence: input.confidence ?? 1,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.entities.toEntityDetail(input.fromEntityId);
    }

    async removeEntityRelation(input: {
        fromEntityId: string;
        toEntityId: string;
        relationType: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<EntityDetail | null> {
        const entity = await this.prisma.entity.findUnique({
            where: { id: input.fromEntityId },
            select: { id: true },
        });
        if (!entity) {
            throw new EntityNotFoundError(input.fromEntityId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entityRelation.findUnique({
                where: {
                    fromEntityId_toEntityId_relationType: {
                        fromEntityId: input.fromEntityId,
                        toEntityId: input.toEntityId,
                        relationType: input.relationType,
                    },
                },
                select: { id: true },
            });
            if (!existing) {
                return;
            }
            await tx.entityRelation.delete({
                where: { id: existing.id },
            });
            await appendDomainEventRaw(tx, {
                type: "entity.relation_removed.v1",
                aggregateType: "Entity",
                aggregateId: input.fromEntityId,
                payload: {
                    fromEntityId: input.fromEntityId,
                    toEntityId: input.toEntityId,
                    relationType: input.relationType,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.entities.toEntityDetail(input.fromEntityId);
    }



    async reassignStoryEntitiesForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        const obsoleteStoryEntities = await db.storyEntity.findMany({
            where: { storyId: input.obsoleteStoryId },
        });
        for (const link of obsoleteStoryEntities) {
            const existing = await db.storyEntity.findUnique({
                where: {
                    storyId_entityId: {
                        storyId: input.canonicalStoryId,
                        entityId: link.entityId,
                    },
                },
            });
            if (!existing) {
                await db.storyEntity.update({
                    where: { id: link.id },
                    data: { storyId: input.canonicalStoryId },
                });
            } else {
                await db.storyEntity.delete({ where: { id: link.id } });
                await this.domainEvents.append(tx, {
                    type: "story_entity.merged.v1",
                    aggregateType: "Entity",
                    aggregateId: link.entityId,
                    payload: {
                        entityId: link.entityId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        canonicalStoryId: input.canonicalStoryId,
                        actor: input.actor,
                        reason: input.reason,
                    },
                });
            }
        }
    }

    async reassignEntitiesForSplit(
        tx: TransactionContext,
        input: {
            shellStoryId: string;
            entityIds: readonly string[];
            successorStoryId: string;
        },
    ): Promise<void> {
        if (input.entityIds.length === 0) return;
        const db = requirePrismaTx(tx);
        await db.storyEntity.updateMany({
            where: {
                storyId: input.shellStoryId,
                entityId: { in: [...input.entityIds] },
            },
            data: { storyId: input.successorStoryId },
        });
    }
}
