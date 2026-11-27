import type { TopicDetail } from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    StoryNotFoundError,
    TopicMembershipNotFoundError,
    TopicNotFoundError,
    type TopicMemberRole,
} from "../../../shared/primitives/index.js";
import { requirePrismaTx, type TransactionContext } from "../../../shared/storage/index.js";
import { appendDomainEventRaw, type DomainEventWriterPort } from "../../workflow/index.js";
import type { TopicStoryMembershipWriterPort, TopicStoryReaderPort } from "../ports/topics.port.js";
import type { PrismaTopicsAdapter } from "./topics-adapter.js";

export class PrismaTopicMembershipsAdapter implements TopicStoryMembershipWriterPort {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly topics: PrismaTopicsAdapter,
        private readonly storyReader: TopicStoryReaderPort,
    ) {}

    protected async appendMembershipRevision(
        tx: Prisma.TransactionClient,
        input: {
            membershipId: string;
            role: string;
            reason: string | null;
            actor: string | null;
            tombstone: boolean;
        },
    ): Promise<void> {
        const latest = await tx.topicMembershipRevision.findFirst({
            where: { membershipId: input.membershipId },
            orderBy: { revision: "desc" },
            select: { revision: true },
        });
        const created = await tx.topicMembershipRevision.create({
            data: {
                membershipId: input.membershipId,
                revision: (latest?.revision ?? 0) + 1,
                role: input.role,
                reason: input.reason,
                actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                tombstone: input.tombstone,
            },
        });
        await tx.topicMembership.update({
            where: { id: input.membershipId },
            data: { currentRevisionId: created.id },
        });
    }


    protected findTopicMembership(
        tx: Prisma.TransactionClient,
        topicId: string,
        storyId: string,
    ) {
        return tx.topicMembership.findUnique({
            where: { topicId_storyId: { topicId, storyId } },
            include: { currentRevision: true },
        });
    }

    async addTopicMember(input: {
        topicId: string;
        storyId: string;
        role: TopicMemberRole;
        reason?: string | null;
        actor?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.topics.resolveCanonicalTopicId(input.topicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.topicId);
        }
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const membership = await this.findTopicMembership(
                tx,
                canonicalTopicId,
                canonicalStoryId,
            );
            if (!membership) {
                const created = await tx.topicMembership.create({
                    data: { topicId: canonicalTopicId, storyId: canonicalStoryId },
                });
                await this.appendMembershipRevision(tx, {
                    membershipId: created.id,
                    role: input.role,
                    reason: input.reason ?? null,
                    actor: input.actor ?? null,
                    tombstone: false,
                });
                await appendDomainEventRaw(tx, {
                    type: "topic.member_added.v1",
                    aggregateType: "Topic",
                    aggregateId: canonicalTopicId,
                    payload: {
                        topicId: canonicalTopicId,
                        storyId: canonicalStoryId,
                        role: input.role,
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                    },
                });
                return;
            }
            if (membership.currentRevision && !membership.currentRevision.tombstone) {
                // Already an active member; role changes go through update-role.
                return;
            }
            await this.appendMembershipRevision(tx, {
                membershipId: membership.id,
                role: input.role,
                reason: input.reason ?? null,
                actor: input.actor ?? null,
                tombstone: false,
            });
            await appendDomainEventRaw(tx, {
                type: "topic.member_added.v1",
                aggregateType: "Topic",
                aggregateId: canonicalTopicId,
                payload: {
                    topicId: canonicalTopicId,
                    storyId: canonicalStoryId,
                    role: input.role,
                    restored: true,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.topics.toTopicDetail(canonicalTopicId);
    }

    async updateTopicMemberRole(input: {
        topicId: string;
        storyId: string;
        role: TopicMemberRole;
        reason?: string | null;
        actor?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.topics.resolveCanonicalTopicId(input.topicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.topicId);
        }
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const membership = await this.findTopicMembership(
                tx,
                canonicalTopicId,
                canonicalStoryId,
            );
            if (!membership || !membership.currentRevision || membership.currentRevision.tombstone) {
                throw new TopicMembershipNotFoundError(
                    `Topic member not found or removed: ${input.topicId}/${input.storyId}`,
                );
            }
            if (membership.currentRevision.role === input.role) {
                return;
            }
            await this.appendMembershipRevision(tx, {
                membershipId: membership.id,
                role: input.role,
                reason: input.reason ?? null,
                actor: input.actor ?? null,
                tombstone: false,
            });
            await appendDomainEventRaw(tx, {
                type: "topic.member_role_updated.v1",
                aggregateType: "Topic",
                aggregateId: canonicalTopicId,
                payload: {
                    topicId: canonicalTopicId,
                    storyId: canonicalStoryId,
                    role: input.role,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.topics.toTopicDetail(canonicalTopicId);
    }

    async removeTopicMember(input: {
        topicId: string;
        storyId: string;
        reason?: string | null;
        actor?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.topics.resolveCanonicalTopicId(input.topicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.topicId);
        }
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const membership = await this.findTopicMembership(
                tx,
                canonicalTopicId,
                canonicalStoryId,
            );
            if (!membership || !membership.currentRevision) {
                throw new TopicMembershipNotFoundError(
                    `Topic member not found: ${input.topicId}/${input.storyId}`,
                );
            }
            if (membership.currentRevision.tombstone) {
                return;
            }
            await this.appendMembershipRevision(tx, {
                membershipId: membership.id,
                role: membership.currentRevision.role,
                reason: input.reason ?? null,
                actor: input.actor ?? null,
                tombstone: true,
            });
            await appendDomainEventRaw(tx, {
                type: "topic.member_removed.v1",
                aggregateType: "Topic",
                aggregateId: canonicalTopicId,
                payload: {
                    topicId: canonicalTopicId,
                    storyId: canonicalStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.topics.toTopicDetail(canonicalTopicId);
    }

    async restoreTopicMember(input: {
        topicId: string;
        storyId: string;
        role: TopicMemberRole;
        reason?: string | null;
        actor?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.topics.resolveCanonicalTopicId(input.topicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.topicId);
        }
        const canonicalStoryId = await this.storyReader.resolveCanonicalStoryId(input.storyId);
        if (!canonicalStoryId) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const membership = await this.findTopicMembership(
                tx,
                canonicalTopicId,
                canonicalStoryId,
            );
            if (!membership || !membership.currentRevision) {
                throw new TopicMembershipNotFoundError(
                    `Topic member not found: ${input.topicId}/${input.storyId}`,
                );
            }
            if (!membership.currentRevision.tombstone) {
                return;
            }
            await this.appendMembershipRevision(tx, {
                membershipId: membership.id,
                role: input.role,
                reason: input.reason ?? null,
                actor: input.actor ?? null,
                tombstone: false,
            });
            await appendDomainEventRaw(tx, {
                type: "topic.member_restored.v1",
                aggregateType: "Topic",
                aggregateId: canonicalTopicId,
                payload: {
                    topicId: canonicalTopicId,
                    storyId: canonicalStoryId,
                    role: input.role,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.topics.toTopicDetail(canonicalTopicId);
    }


    async reassignStoryMembershipsForMerge(
        tx: TransactionContext,
        input: {
            obsoleteStoryId: string;
            canonicalStoryId: string;
            actor: string | null;
            reason: string | null;
        },
    ): Promise<void> {
        const db = requirePrismaTx(tx);
        const obsoleteMemberships = await db.topicMembership.findMany({
            where: { storyId: input.obsoleteStoryId },
        });
        for (const membership of obsoleteMemberships) {
            const existing = await db.topicMembership.findUnique({
                where: {
                    topicId_storyId: {
                        topicId: membership.topicId,
                        storyId: input.canonicalStoryId,
                    },
                },
            });
            if (!existing) {
                await db.topicMembership.update({
                    where: { id: membership.id },
                    data: { storyId: input.canonicalStoryId },
                });
            } else {
                await db.topicMembership.delete({ where: { id: membership.id } });
                await this.domainEvents.append(tx, {
                    type: "topic.membership_merged.v1",
                    aggregateType: "Topic",
                    aggregateId: membership.topicId,
                    payload: {
                        topicId: membership.topicId,
                        obsoleteStoryId: input.obsoleteStoryId,
                        canonicalStoryId: input.canonicalStoryId,
                        actor: input.actor,
                        reason: input.reason,
                    },
                });
            }
        }
    }

    async reassignMembershipsForSplit(
        tx: TransactionContext,
        input: {
            shellStoryId: string;
            topicIds: readonly string[];
            successorStoryId: string;
        },
    ): Promise<void> {
        if (input.topicIds.length === 0) return;
        const db = requirePrismaTx(tx);
        await db.topicMembership.updateMany({
            where: {
                storyId: input.shellStoryId,
                topicId: { in: [...input.topicIds] },
            },
            data: { storyId: input.successorStoryId },
        });
    }
}

