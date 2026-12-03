import {
    contentKindSchema,
    discoveryChannelSchema,
    sourceKindSchema,
    type ContentMetrics,
    type DiscoveryChannel,
    type EntryDetail,
    type EntryRelatedStory,
    type Publisher,
    type StoryDetail,
    type StoryKeyFact,
    type StoryTimeRange,
    type TemporalValue,
} from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { toStoryReadStateSnapshot } from "../../../shared/primitives/index.js";
import { parseJson } from "../../../shared/storage/index.js";
import { entryRelationIndexByEntry, exactTemporalValue, toAssetSnapshot } from "../../content/index.js";

function observationDiscoveryChannel(discoveryContextJson: string | null): DiscoveryChannel {
    const parsed = parseJson<{ channel?: unknown }>(discoveryContextJson);
    const channel = discoveryChannelSchema.safeParse(parsed?.channel);
    return channel.success ? channel.data : "unknown";
}

export class PrismaStoryReadAdapter {
    constructor(private readonly prisma: PrismaClient) {}

    private toAssetSnapshot = toAssetSnapshot;

    async resolveCanonicalStoryId(storyId: string): Promise<string | null> {
        const alias = await this.prisma.storyAlias.findUnique({
            where: { id: storyId },
            select: { canonicalStoryId: true },
        });
        if (alias) {
            return alias.canonicalStoryId;
        }
        const story = await this.prisma.story.findUnique({
            where: { id: storyId },
            select: { id: true },
        });
        return story?.id ?? null;
    }

    // A Story with any replacement row is a historical shell: it keeps its id
    // and history but must not be merged, re-split or re-versioned
    // (ADR-0012 decision 6).
    async story(storyId: string): Promise<StoryDetail | null> {
        const canonicalId = await this.resolveCanonicalStoryId(storyId);
        if (!canonicalId) {
            return null;
        }
        const story = await this.prisma.story.findUnique({
            where: { id: canonicalId },
            include: {
                currentRevision: true,
                // The reverse edge of `replacedBy`: which shell this Story came
                // from. A successor needs it to point back at the user state
                // parked on the shell (ADR-0020); without it a shell that kept
                // no members is unreachable from anywhere.
                splitFrom: {
                    include: { story: { include: { currentRevision: { select: { title: true } } } } },
                },
                storyEntities: {
                    include: {
                        entity: {
                            include: { currentRevision: true },
                        },
                    },
                },
                entries: {
                    orderBy: { updatedAt: "desc" },
                    include: {
                        sourceInstance: true,
                        currentRevision: {
                            include: { assets: true },
                        },
                        revisions: {
                            orderBy: { revision: "desc" },
                            include: { assets: true },
                        },
                        observations: {
                            orderBy: { capturedAt: "desc" },
                        },
                    },
                },
            },
        });
        if (!story || !story.currentRevision) {
            return null;
        }
        // A historical shell may have no primary member left; it is still
        // readable through its current Revision and replacedBy list
        // (ADR-0012 decision 2).
        const shellReplacements = await this.prisma.storyReplacement.findMany({
            where: { storyId: canonicalId },
            include: { successor: { include: { currentRevision: { select: { title: true } } } } },
            orderBy: { createdAt: "asc" },
        });
        // Reverse view of the auxiliary relations: one query for every member
        // entry, then group in memory (ADR-0011 decision 6).
        const memberLinks = await this.prisma.entryStoryLink.findMany({
            where: { entryId: { in: story.entries.map((entry) => entry.id) } },
            include: { story: { include: { currentRevision: { select: { title: true } } } } },
        });
        const relatedByEntry = new Map<string, EntryRelatedStory[]>();
        for (const link of memberLinks) {
            const related = relatedByEntry.get(link.entryId) ?? [];
            related.push({
                storyId: link.storyId,
                relationType: link.relationType,
                title: link.story.currentRevision?.title ?? link.storyId,
                reason: link.reason,
            });
            relatedByEntry.set(link.entryId, related);
        }
        // The member-row annotation of ADR-0022 decision 7 is the same relation
        // list EntryDetail already carries, so both projections share it.
        const relationsByEntry = await entryRelationIndexByEntry(
            this.prisma,
            story.entries.map((entry) => entry.id),
        );
        const toEntryDetail = (entry: (typeof story.entries)[number]): EntryDetail => ({
            id: entry.id,
            sourceId: entry.sourceInstance.id,
            sourceName: entry.sourceInstance.name,
            sourceKind: sourceKindSchema.parse(entry.sourceInstance.kind),
            currentRevisionId: entry.currentRevision!.id,
            metrics: parseJson<ContentMetrics>(entry.metricsJson),
            revisions: entry.revisions.map((revision) => ({
                id: revision.id,
                revision: revision.revision,
                title: revision.title,
                summary: revision.summary,
                contentText: revision.contentText,
                webUrl: revision.webUrl,
                contentKind: contentKindSchema.parse(revision.contentKind),
                publisher: parseJson<Publisher>(revision.publisherJson),
                publishedAt: parseJson<TemporalValue>(revision.publishedAtJson)
                    ?? exactTemporalValue(revision.sourcePublishedAt),
                updatedAt: parseJson<TemporalValue>(revision.updatedAtJson),
                sourcePublishedAt: revision.sourcePublishedAt?.toISOString() ?? null,
                createdAt: revision.createdAt.toISOString(),
                assets: revision.assets.map((asset) => this.toAssetSnapshot(asset)),
            })),
            observations: entry.observations.map((observation) => ({
                id: observation.id,
                externalId: observation.externalId,
                externalKey: observation.externalKey,
                eventKind: observation.eventKind as "create" | "update" | "delete" | "snapshot",
                webUrl: observation.webUrl,
                capturedAt: observation.capturedAt.toISOString(),
                sourcePublishedAt: observation.sourcePublishedAt?.toISOString() ?? null,
                discoveryChannel: observationDiscoveryChannel(observation.discoveryContextJson),
            })),
            relatedStories: relatedByEntry.get(entry.id) ?? [],
            relations: relationsByEntry.get(entry.id) ?? [],
        });
        const entries = story.entries
            .filter((entry) => entry.currentRevision !== null)
            .map(toEntryDetail);
        const entities = story.storyEntities
            .filter((link) => link.entity.currentRevision !== null)
            .map((link) => ({
                entityId: link.entityId,
                name: link.entity.currentRevision!.name,
                type: link.entity.currentRevision!.type,
                producer: link.producer,
                producerVersion: link.producerVersion,
                confidence: link.confidence,
                evidence: link.evidence,
                actor: link.actorJson == null ? null : parseJson<string>(link.actorJson),
                reason: link.reason,
            }));
        // User-organization state for this Story: attached labels and the
        // lightweight favorite flag (ADR-0009). Queried separately because
        // LabelAssignment/Favorite carry polymorphic targets, not Story FKs.
        const [labelAssignments, favorite, evidenceLinks, topicMemberships, readStateRow] = await Promise.all([
            this.prisma.labelAssignment.findMany({
                where: { targetType: "story", targetId: canonicalId },
                include: { label: { select: { id: true, name: true } } },
            }),
            this.prisma.favorite.findUnique({
                where: {
                    targetType_targetId: { targetType: "story", targetId: canonicalId },
                },
                select: { id: true },
            }),
            // Auxiliary Entry↔Story relations: these entries are evidence for
            // (or mention) this Story without being primary members
            // (ADR-0011 decision 6).
            this.prisma.entryStoryLink.findMany({
                where: { storyId: canonicalId },
                orderBy: { createdAt: "desc" },
                include: {
                    entry: {
                        include: {
                            sourceInstance: { select: { id: true, name: true } },
                            currentRevision: { select: { title: true } },
                        },
                    },
                },
            }),
            // Active Topic memberships, so a client can decide which Topics a
            // split moves to which successor (ADR-0012 decision 3).
            this.prisma.topicMembership.findMany({
                where: { storyId: canonicalId, currentRevision: { tombstone: false } },
                include: {
                    currentRevision: { select: { role: true } },
                    topic: { include: { currentRevision: { select: { title: true } } } },
                },
            }),
            this.prisma.storyReadState.findUnique({
                where: { storyId: canonicalId },
            }),
        ]);
        return {
            story: {
                id: story.id,
                kind: story.kind as "event" | "document" | "media" | "thread",
                subtype: story.subtype,
                revisionId: story.currentRevision.id,
                title: story.currentRevision.title,
                summary: story.currentRevision.summary,
                timeRange: parseJson<StoryTimeRange>(story.currentRevision.timeRangeJson),
                keyFacts: parseJson<StoryKeyFact[]>(story.currentRevision.keyFactsJson) ?? [],
                producer: story.currentRevision.producer,
                status: shellReplacements.length > 0 ? "split" : "active",
                replacedBy: shellReplacements.map((replacement) => ({
                    storyId: replacement.successorStoryId,
                    title: replacement.successor.currentRevision?.title
                        ?? replacement.successorStoryId,
                    kind: replacement.successor.kind as "event" | "document" | "media" | "thread",
                })),
                // A Story is produced by at most one split, so the reverse edge
                // is a single row (or none for a Story that was never split).
                splitFrom: story.splitFrom.length > 0
                    ? {
                        storyId: story.splitFrom[0]!.storyId,
                        title: story.splitFrom[0]!.story.currentRevision?.title
                            ?? story.splitFrom[0]!.storyId,
                        kind: story.splitFrom[0]!.story.kind as "event" | "document" | "media" | "thread",
                    }
                    : null,
            },
            entry: entries[0] ?? null,
            entries,
            topics: topicMemberships.map((membership) => ({
                topicId: membership.topicId,
                title: membership.topic.currentRevision?.title ?? membership.topicId,
                role: membership.currentRevision?.role ?? "core",
            })),
            entities,
            labels: labelAssignments.map((assignment) => ({
                id: assignment.label.id,
                name: assignment.label.name,
            })),
            favorited: favorite !== null,
            readState: toStoryReadStateSnapshot(story.id, story.currentRevision.id, readStateRow),
            evidence: evidenceLinks.map((link) => ({
                entryId: link.entryId,
                sourceId: link.entry.sourceInstance.id,
                sourceName: link.entry.sourceInstance.name,
                relationType: link.relationType,
                title: link.entry.currentRevision?.title ?? null,
                producer: link.producer,
                producerVersion: link.producerVersion,
                confidence: link.confidence,
                evidence: link.evidence,
                actor: link.actorJson == null ? null : parseJson<string>(link.actorJson),
                reason: link.reason,
            })),
        };
    }


    async isStoryShell(storyId: string): Promise<boolean> {
        const replacement = await this.prisma.storyReplacement.findFirst({
            where: { storyId },
            select: { id: true },
        });
        return replacement !== null;
    }

    async readForAutoKnowledge(storyId: string): Promise<{
        storyId: string;
        storyRevisionId: string;
        isHistoricalShell: boolean;
        entryRevisionIds: readonly string[];
    } | null> {
        const canonicalId = await this.resolveCanonicalStoryId(storyId);
        if (!canonicalId) {
            return null;
        }
        const story = await this.prisma.story.findUnique({
            where: { id: canonicalId },
            select: {
                id: true,
                currentRevisionId: true,
                successors: { take: 1, select: { id: true } },
                entries: {
                    orderBy: { updatedAt: "desc" },
                    take: 8,
                    select: { currentRevisionId: true },
                },
            },
        });
        if (!story || !story.currentRevisionId) {
            return null;
        }
        const seen = new Set<string>();
        const entryRevisionIds: string[] = [];
        for (const entry of story.entries) {
            if (entry.currentRevisionId && !seen.has(entry.currentRevisionId)) {
                seen.add(entry.currentRevisionId);
                entryRevisionIds.push(entry.currentRevisionId);
            }
        }
        return {
            storyId: story.id,
            storyRevisionId: story.currentRevisionId,
            isHistoricalShell: story.successors.length > 0,
            entryRevisionIds,
        };
    }
}
