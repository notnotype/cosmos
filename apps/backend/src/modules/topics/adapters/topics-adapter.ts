import type { TopicDetail, TopicPage, TopicSummary } from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    StoryNotFoundError,
    toStoryReadStateSnapshot,
    TopicMergeConflictError,
    TopicNotFoundError,
    TopicRevisionConflictError,
} from "../../../shared/primitives/index.js";
import { parseJson, requirePrismaTx, type UnitOfWork } from "../../../shared/storage/index.js";
import type { SpotlightPlacementWriterPort } from "../../board/index.js";
import { appendDomainEventRaw, type DomainEventWriterPort } from "../../workflow/index.js";
import { fingerprintTopicRevision } from "../domain/topic-fingerprint.js";
import { appendTopicMembershipRevision } from "./topic-membership-helpers.js";
import type { TopicStoryReaderPort } from "../ports/topics.port.js";

export class PrismaTopicsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly uow: UnitOfWork,
        private readonly domainEvents: DomainEventWriterPort,
        private readonly spotlights: SpotlightPlacementWriterPort,
        private readonly storyReader: TopicStoryReaderPort,
    ) {}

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

    async resolveCanonicalTopicId(topicId: string): Promise<string | null> {
        const alias = await this.prisma.topicAlias.findUnique({
            where: { id: topicId },
            select: { canonicalTopicId: true },
        });
        if (alias) {
            return alias.canonicalTopicId;
        }
        const topic = await this.prisma.topic.findUnique({
            where: { id: topicId },
            select: { id: true },
        });
        return topic?.id ?? null;
    }

    async toTopicDetail(topicId: string): Promise<TopicDetail | null> {
        const topic = await this.prisma.topic.findUnique({
            where: { id: topicId },
            include: {
                currentRevision: true,
                memberships: {
                    include: { currentRevision: true },
                },
            },
        });
        if (!topic || !topic.currentRevision) {
            return null;
        }
        // 批量取成员 Story 的当前标题：话题页要直接列出成员，逐个查询会变成 N+1。
        const memberStoryIds = topic.memberships
            .filter((membership) => membership.currentRevision !== null)
            .map((membership) => membership.storyId);
        const [memberStories, readStateRows] = memberStoryIds.length === 0
            ? [[], []]
            : await Promise.all([
                this.prisma.story.findMany({
                    where: { id: { in: memberStoryIds } },
                    select: {
                        id: true,
                        currentRevisionId: true,
                        currentRevision: { select: { title: true } },
                    },
                }),
                this.prisma.storyReadState.findMany({
                    where: { storyId: { in: memberStoryIds } },
                }),
            ]);
        const storyById = new Map(
            memberStories.map((story) => [story.id, story]),
        );
        const readStateByStoryId = new Map(
            readStateRows.map((row) => [row.storyId, row]),
        );
        const members = topic.memberships
            .filter((membership) => membership.currentRevision !== null)
            .map((membership) => {
                const story = storyById.get(membership.storyId);
                return {
                    storyId: membership.storyId,
                    role: membership.currentRevision!.role,
                    reason: membership.currentRevision!.reason,
                    actor: membership.currentRevision!.actorJson == null
                        ? null
                        : parseJson<string>(membership.currentRevision!.actorJson),
                    revision: membership.currentRevision!.revision,
                    removed: membership.currentRevision!.tombstone,
                    // 历史壳可能没有当前 Revision，此时标题按 null 投影而不是省略字段。
                    title: story?.currentRevision?.title ?? null,
                    readState: toStoryReadStateSnapshot(
                        membership.storyId,
                        story?.currentRevisionId ?? null,
                        readStateByStoryId.get(membership.storyId),
                    ),
                };
            });
        return {
            topic: {
                id: topic.id,
                revisionId: topic.currentRevision.id,
                title: topic.currentRevision.title,
                purpose: topic.currentRevision.purpose,
                scope: topic.currentRevision.scope,
            },
            members,
        };
    }


    async topic(topicId: string): Promise<TopicDetail | null> {
        const canonicalId = await this.resolveCanonicalTopicId(topicId);
        if (!canonicalId) {
            return null;
        }
        return this.toTopicDetail(canonicalId);
    }


    async createTopic(input: {
        title: string;
        purpose: string;
        scope: string | null;
        seedStoryId?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<TopicDetail | null> {
        let canonicalSeedStoryId: string | null = null;
        if (input.seedStoryId) {
            canonicalSeedStoryId = await this.storyReader.resolveCanonicalStoryId(input.seedStoryId);
            if (!canonicalSeedStoryId) {
                throw new StoryNotFoundError(input.seedStoryId);
            }
        }
        const fingerprint = fingerprintTopicRevision({
            title: input.title,
            purpose: input.purpose,
            scope: input.scope,
        });
        const topicId = await this.prisma.$transaction(async (tx) => {
            const topic = await tx.topic.create({ data: {} });
            const revision = await tx.topicRevision.create({
                data: {
                    topicId: topic.id,
                    revision: 1,
                    fingerprint,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                    title: input.title,
                    purpose: input.purpose,
                    scope: input.scope,
                },
            });
            await tx.topic.update({
                where: { id: topic.id },
                data: { currentRevisionId: revision.id },
            });
            if (canonicalSeedStoryId) {
                const membership = await tx.topicMembership.create({
                    data: { topicId: topic.id, storyId: canonicalSeedStoryId },
                });
                await appendTopicMembershipRevision(tx, {
                    membershipId: membership.id,
                    role: "core",
                    reason: "seed",
                    actor: input.actor ?? null,
                    tombstone: false,
                });
            }
            await appendDomainEventRaw(tx, {
                type: "topic.created.v1",
                aggregateType: "Topic",
                aggregateId: topic.id,
                payload: {
                    topicId: topic.id,
                    seedStoryId: canonicalSeedStoryId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
            return topic.id;
        });
        return this.toTopicDetail(topicId);
    }

    async updateTopic(input: {
        topicId: string;
        baseRevisionId: string;
        title: string;
        purpose: string;
        scope: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.resolveCanonicalTopicId(input.topicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.topicId);
        }
        const topic = await this.prisma.topic.findUnique({
            where: { id: canonicalTopicId },
            include: { currentRevision: true },
        });
        if (!topic) {
            throw new TopicNotFoundError(input.topicId);
        }
        if (!topic.currentRevision || topic.currentRevision.id !== input.baseRevisionId) {
            throw new TopicRevisionConflictError(input.topicId);
        }
        const fingerprint = fingerprintTopicRevision({
            title: input.title,
            purpose: input.purpose,
            scope: input.scope,
        });
        if (topic.currentRevision.fingerprint === fingerprint) {
            return this.toTopicDetail(canonicalTopicId);
        }
        await this.prisma.$transaction(async (tx) => {
            const latest = await tx.topicRevision.findFirst({
                where: { topicId: canonicalTopicId },
                orderBy: { revision: "desc" },
                select: { revision: true },
            });
            const created = await tx.topicRevision.create({
                data: {
                    topicId: canonicalTopicId,
                    revision: (latest?.revision ?? 0) + 1,
                    fingerprint,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                    reason: input.reason ?? null,
                    title: input.title,
                    purpose: input.purpose,
                    scope: input.scope,
                },
            });
            await tx.topic.update({
                where: { id: canonicalTopicId },
                data: { currentRevisionId: created.id },
            });
            await appendDomainEventRaw(tx, {
                type: "topic.revision_created.v1",
                aggregateType: "Topic",
                aggregateId: canonicalTopicId,
                payload: {
                    topicId: canonicalTopicId,
                    baseRevisionId: input.baseRevisionId,
                    revision: created.revision,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                },
            });
        });
        return this.toTopicDetail(canonicalTopicId);
    }


    async mergeTopics(input: {
        canonicalTopicId: string;
        obsoleteTopicIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<TopicDetail | null> {
        const canonicalTopicId = await this.resolveCanonicalTopicId(input.canonicalTopicId);
        if (!canonicalTopicId) {
            throw new TopicNotFoundError(input.canonicalTopicId);
        }
        const obsoleteTopicIds = [...new Set(input.obsoleteTopicIds)];
        if (obsoleteTopicIds.includes(canonicalTopicId)) {
            throw new TopicMergeConflictError(`Cannot merge Topic into itself: ${canonicalTopicId}`);
        }
        for (const obsoleteTopicId of obsoleteTopicIds) {
            const resolved = await this.resolveCanonicalTopicId(obsoleteTopicId);
            if (!resolved) {
                throw new TopicNotFoundError(obsoleteTopicId);
            }
            if (resolved !== obsoleteTopicId) {
                throw new TopicMergeConflictError(`Topic is already merged: ${obsoleteTopicId}`);
            }
        }
        await this.uow.run(async (txCtx) => {
            const tx = requirePrismaTx(txCtx);
            for (const obsoleteTopicId of obsoleteTopicIds) {
                const obsoleteMemberships = await tx.topicMembership.findMany({
                    where: { topicId: obsoleteTopicId },
                });
                for (const membership of obsoleteMemberships) {
                    const existing = await this.findTopicMembership(
                        tx,
                        canonicalTopicId,
                        membership.storyId,
                    );
                    if (!existing) {
                        await tx.topicMembership.update({
                            where: { id: membership.id },
                            data: { topicId: canonicalTopicId },
                        });
                    } else {
                        await tx.topicMembership.delete({
                            where: { id: membership.id },
                        });
                        await this.domainEvents.append(txCtx, {
                            type: "topic.membership_merged.v1",
                            aggregateType: "Topic",
                            aggregateId: canonicalTopicId,
                            payload: {
                                obsoleteTopicId,
                                canonicalTopicId,
                                storyId: membership.storyId,
                                actor: input.actor ?? null,
                                reason: input.reason ?? null,
                            },
                        });
                    }
                }
                await this.spotlights.reassignTargetSpotlights(txCtx, {
                    targetType: "topic",
                    obsoleteTargetId: obsoleteTopicId,
                    canonicalTargetId: canonicalTopicId,
                    actor: input.actor ?? null,
                    reason: input.reason ?? null,
                });
                await tx.topicAlias.create({
                    data: { id: obsoleteTopicId, canonicalTopicId },
                });
                await this.domainEvents.append(txCtx, {
                    type: "topic.merged.v1",
                    aggregateType: "Topic",
                    aggregateId: canonicalTopicId,
                    payload: {
                        obsoleteTopicId,
                        canonicalTopicId,
                        actor: input.actor ?? null,
                        reason: input.reason ?? null,
                    },
                });
            }
        });
        return this.toTopicDetail(canonicalTopicId);
    }

    async listTopics(input: {
        cursor?: string;
        limit: number;
    }): Promise<TopicPage> {
        const parsed = input.cursor ? Number.parseInt(input.cursor, 10) : 0;
        const offset = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
        const topics = await this.prisma.topic.findMany({
            orderBy: { updatedAt: "desc" },
            skip: offset,
            take: input.limit + 1,
            include: {
                currentRevision: true,
                memberships: { include: { currentRevision: true } },
            },
        });
        const hasNext = topics.length > input.limit;
        const page = hasNext ? topics.slice(0, input.limit) : topics;
        const items: TopicSummary[] = page.map((topic) => ({
            id: topic.id,
            revisionId: topic.currentRevision?.id ?? "",
            title: topic.currentRevision?.title ?? "",
            purpose: topic.currentRevision?.purpose ?? "",
            scope: topic.currentRevision?.scope ?? null,
            memberCount: topic.memberships.filter((membership) => {
                return membership.currentRevision !== null
                    && !membership.currentRevision.tombstone;
            }).length,
            updatedAt: topic.updatedAt.toISOString(),
        }));
        return {
            items,
            nextCursor: hasNext ? String(offset + input.limit) : null,
        };
    }


}
