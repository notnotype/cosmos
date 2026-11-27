import type { StoryDetail } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    EntryNotFoundError,
    EntryStoryLinkConflictError,
    StoryNotFoundError,
    type EntityLinkProvenanceInput,
    type EntryStoryRelationType,
} from "../../../shared/primitives/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";

export class PrismaEntryStoryLinksAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly resolveCanonicalStoryIdFn: (storyId: string) => Promise<string | null>,
        private readonly getStoryDetailFn: (storyId: string) => Promise<StoryDetail | null>,
    ) {}

    async linkEntryStory(input: {
        entryId: string;
        storyId: string;
        relationType: EntryStoryRelationType;
        producer?: string | null;
        producerVersion?: string | null;
        confidence?: number | null;
        evidence?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const entry = await this.prisma.entry.findUnique({
            where: { id: input.entryId },
            select: { id: true, storyId: true },
        });
        if (!entry) {
            throw new EntryNotFoundError(input.entryId);
        }
        const canonicalStoryId = await this.resolveCanonicalStoryIdFn(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        const primaryStoryId = entry.storyId == null
            ? null
            : await this.resolveCanonicalStoryIdFn(entry.storyId);
        if (primaryStoryId === canonicalStoryId) {
            throw new EntryStoryLinkConflictError(input.entryId, canonicalStoryId);
        }
        const producer = input.producer?.trim() || "human";
        const actorJson = input.actor == null ? null : JSON.stringify(input.actor);
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entryStoryLink.findUnique({
                where: {
                    entryId_storyId: {
                        entryId: input.entryId,
                        storyId: canonicalStoryId,
                    },
                },
            });
            // One pair keeps exactly one meaning: re-linking overwrites the
            // relation type and provenance, and an identical replay is a no-op
            // (ADR-0011 decision 1).
            if (existing) {
                const unchanged = existing.relationType === input.relationType
                    && existing.producer === producer
                    && existing.producerVersion === (input.producerVersion ?? null)
                    && existing.confidence === (input.confidence ?? 1)
                    && existing.evidence === (input.evidence ?? null)
                    && existing.actorJson === actorJson
                    && existing.reason === (input.reason ?? null);
                if (unchanged) {
                    return;
                }
                await tx.entryStoryLink.update({
                    where: { id: existing.id },
                    data: {
                        relationType: input.relationType,
                        producer,
                        producerVersion: input.producerVersion ?? null,
                        confidence: input.confidence ?? 1,
                        evidence: input.evidence ?? null,
                        actorJson,
                        reason: input.reason ?? null,
                    },
                });
            } else {
                await tx.entryStoryLink.create({
                    data: {
                        entryId: input.entryId,
                        storyId: canonicalStoryId,
                        relationType: input.relationType,
                        producer,
                        producerVersion: input.producerVersion ?? null,
                        confidence: input.confidence ?? 1,
                        evidence: input.evidence ?? null,
                        actorJson,
                        reason: input.reason ?? null,
                    },
                });
            }
            await appendDomainEventRaw(tx, {
                type: "entry.story_linked.v1",
                aggregateType: "Entry",
                aggregateId: input.entryId,
                payload: {
                    entryId: input.entryId,
                    storyId: canonicalStoryId,
                    relationType: input.relationType,
                    producer,
                    confidence: input.confidence ?? 1,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.getStoryDetailFn(canonicalStoryId);
    }

    async unlinkEntryStory(input: {
        entryId: string;
        storyId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null> {
        const entry = await this.prisma.entry.findUnique({
            where: { id: input.entryId },
            select: { id: true },
        });
        if (!entry) {
            throw new EntryNotFoundError(input.entryId);
        }
        const canonicalStoryId = await this.resolveCanonicalStoryIdFn(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.entryStoryLink.findUnique({
                where: {
                    entryId_storyId: {
                        entryId: input.entryId,
                        storyId: canonicalStoryId,
                    },
                },
            });
            if (!existing) {
                return;
            }
            await tx.entryStoryLink.delete({ where: { id: existing.id } });
            await appendDomainEventRaw(tx, {
                type: "entry.story_unlinked.v1",
                aggregateType: "Entry",
                aggregateId: input.entryId,
                payload: {
                    entryId: input.entryId,
                    storyId: canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.getStoryDetailFn(canonicalStoryId);
    }


}
