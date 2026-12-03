import {
    contentKindSchema,
    discoveryChannelSchema,
    sourceKindSchema,
    type ContentMetrics,
    type DiscoveryChannel,
    type EntryDetail,
    type EntryPage,
    type FeedItem,
    type FeedPage,
    type Publisher,
    type ReadStatusFilter,
    type RevisionDetail,
    type SearchPage,
    type SearchQuery,
    type TemporalValue,
} from "@cosmos/api-views";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
    toStoryReadStateSnapshot,
    type StoryReadStateRowLike,
} from "../../../shared/primitives/index.js";
import { parseCursor, parseIdList, parseJson } from "../../../shared/storage/index.js";
import { entryRelationIndexByEntry, exactTemporalValue, toAssetSnapshot } from "./content-helpers.js";

function observationDiscoveryChannel(discoveryContextJson: string | null): DiscoveryChannel {
    const parsed = parseJson<{ channel?: unknown }>(discoveryContextJson);
    const channel = discoveryChannelSchema.safeParse(parsed?.channel);
    return channel.success ? channel.data : "unknown";
}

/**
 * 把用户输入变成 FTS5 查询：按空白切成词，每段作为字面短语（内部引号双写转义）。
 *
 * `MATCH` 有自己的查询语言——`-` 是 NOT、`*` 是前缀通配、括号分组、`OR`/`NEAR`
 * 是运算符。用户给的是关键词而不是查询语句：把 `绝不匹配-212c82` 当查询语言会让
 * SQLite 抛语法错误（实测 `fts5: syntax error near ""`）并让整个请求 500，把
 * `cosmos OR scaffold` 当查询语言则得到用户没要求的布尔语义。这里统一按字面处理，
 * 多词之间保持 AND（与修复前普通词的行为一致）。
 *
 * 返回 null 表示输入里没有可搜索的词（例如只有 `-` 或 `()`）：调用方按「没有文本
 * 条件」处理，而不是拿一个空查询去查。
 */
function toFtsMatchQuery(text: string): string | null {
    const phrases = text
        .split(/\s+/)
        .filter((token) => /[\p{L}\p{N}]/u.test(token))
        .map((token) => `"${token.replaceAll("\"", "\"\"")}"`);
    return phrases.length > 0 ? phrases.join(" ") : null;
}

/**
 * 作者是子串匹配，所以必须转义 LIKE 的通配符：用户输入的 `%` / `_` 要当字面字符，
 * 否则 `a_b` 会意外匹配 `axb`。
 */
function escapeLikePattern(value: string): string {
    return value
        .replaceAll("\\", "\\\\")
        .replaceAll("%", "\\%")
        .replaceAll("_", "\\_");
}
function readStatusSqlCondition(filter: ReadStatusFilter): string {
    switch (filter) {
        case "unread":
            return "rs.id IS NULL";
        case "updated":
            return "(rs.id IS NOT NULL AND (story.currentRevisionId IS NULL OR rs.lastSeenRevisionId != story.currentRevisionId))";
        case "read":
            return "(rs.id IS NOT NULL AND story.currentRevisionId IS NOT NULL AND rs.lastSeenRevisionId = story.currentRevisionId)";
        case "unread_or_updated":
            return "(rs.id IS NULL OR story.currentRevisionId IS NULL OR rs.lastSeenRevisionId != story.currentRevisionId)";
    }
}




export class PrismaSearchAdapter {
    constructor(private readonly prisma: PrismaClient) {}

    private toAssetSnapshot = toAssetSnapshot;

    async entries(input: {
        sourceId?: string;
        cursor?: string;
        limit: number;
    }): Promise<EntryPage> {
        const offset = parseCursor(input.cursor);
        const entries = await this.prisma.entry.findMany({
            where: {
                currentRevisionId: { not: null },
                sourceInstanceId: input.sourceId,
            },
            orderBy: { updatedAt: "desc" },
            skip: offset,
            take: input.limit + 1,
            include: {
                sourceInstance: true,
                currentRevision: {
                    include: { assets: true },
                },
                _count: {
                    select: {
                        observations: true,
                        revisions: true,
                    },
                },
            },
        });
        const hasNext = entries.length > input.limit;
        const items = entries.slice(0, input.limit).flatMap((entry) => {
            if (!entry.currentRevision) {
                return [];
            }
            return [{
                id: entry.id,
                sourceId: entry.sourceInstance.id,
                sourceName: entry.sourceInstance.name,
                sourceKind: sourceKindSchema.parse(entry.sourceInstance.kind),
                storyId: entry.storyId,
                currentRevisionId: entry.currentRevision.id,
                title: entry.currentRevision.title,
                summary: entry.currentRevision.summary,
                webUrl: entry.currentRevision.webUrl,
                contentKind: contentKindSchema.parse(entry.currentRevision.contentKind),
                publisher: parseJson<Publisher>(entry.currentRevision.publisherJson),
                metrics: parseJson<ContentMetrics>(entry.metricsJson),
                publishedAt: entry.currentRevision.sourcePublishedAt?.toISOString() ?? null,
                updatedAt: entry.updatedAt.toISOString(),
                revisionCount: entry._count.revisions,
                observationCount: entry._count.observations,
                assets: entry.currentRevision.assets.map((asset) => this.toAssetSnapshot(asset)),
            }];
        });

        return {
            items,
            nextCursor: hasNext ? String(offset + input.limit) : null,
        };
    }


    async entry(entryId: string): Promise<EntryDetail | null> {
        const entry = await this.prisma.entry.findUnique({
            where: { id: entryId },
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
        });
        if (!entry || !entry.currentRevision) {
            return null;
        }
        const entryLinks = await this.prisma.entryStoryLink.findMany({
            where: { entryId: entry.id },
            include: { story: { include: { currentRevision: { select: { title: true } } } } },
        });
        const relationsByEntry = await entryRelationIndexByEntry(this.prisma, [entry.id]);
        return {
            id: entry.id,
            sourceId: entry.sourceInstance.id,
            sourceName: entry.sourceInstance.name,
            sourceKind: sourceKindSchema.parse(entry.sourceInstance.kind),
            currentRevisionId: entry.currentRevision.id,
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
            relatedStories: entryLinks.map((link) => ({
                storyId: link.storyId,
                relationType: link.relationType,
                title: link.story.currentRevision?.title ?? link.storyId,
                reason: link.reason,
            })),
            relations: relationsByEntry.get(entry.id) ?? [],
        };
    }

    async revision(revisionId: string): Promise<RevisionDetail | null> {
        const revision = await this.prisma.entryRevision.findUnique({
            where: { id: revisionId },
            include: {
                entry: {
                    include: {
                        sourceInstance: true,
                    },
                },
                assets: true,
            },
        });
        if (!revision) {
            return null;
        }
        return {
            id: revision.id,
            entryId: revision.entryId,
            sourceId: revision.entry.sourceInstance.id,
            sourceName: revision.entry.sourceInstance.name,
            sourceKind: sourceKindSchema.parse(revision.entry.sourceInstance.kind),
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
        };
    }


    async feed(input: {
        cursor?: string;
        limit: number;
        readStatus?: ReadStatusFilter;
    }): Promise<FeedPage> {
        const offset = parseCursor(input.cursor);
        if (!input.readStatus) {
            const entries = await this.prisma.entry.findMany({
                orderBy: { updatedAt: "desc" },
                skip: offset,
                take: input.limit + 1,
                include: this.entryInclude(),
            });
            const hasNext = entries.length > input.limit;
            const pageEntries = entries.slice(0, input.limit);
            const readStateByStoryId = await this.loadReadStatesByStoryIds(
                pageEntries.flatMap((entry) => (entry.storyId ? [entry.storyId] : [])),
            );
            const items = pageEntries.map((entry) =>
                this.toFeedItem(entry, readStateByStoryId.get(entry.storyId ?? "")),
            );

            return {
                items,
                nextCursor: hasNext ? String(offset + input.limit) : null,
            };
        }

        const rows = await this.prisma.$queryRawUnsafe<Array<{ id: string }>>(
            `
                SELECT e.id AS id
                FROM Entry e
                JOIN Story story ON story.id = e.storyId
                LEFT JOIN StoryReadState rs ON rs.storyId = e.storyId
                WHERE ${readStatusSqlCondition(input.readStatus)}
                ORDER BY e.updatedAt DESC
                LIMIT ? OFFSET ?
            `,
            input.limit + 1,
            offset,
        );
        const hasNext = rows.length > input.limit;
        const pageIds = rows.slice(0, input.limit).map((row) => row.id);
        if (pageIds.length === 0) {
            return {
                items: [],
                nextCursor: null,
            };
        }
        const entries = await this.prisma.entry.findMany({
            where: { id: { in: pageIds } },
            include: this.entryInclude(),
        });
        const entryById = new Map(entries.map((entry) => [entry.id, entry]));
        const orderedEntries = pageIds.flatMap((id) => {
            const entry = entryById.get(id);
            return entry ? [entry] : [];
        });
        const readStateByStoryId = await this.loadReadStatesByStoryIds(
            orderedEntries.flatMap((entry) => (entry.storyId ? [entry.storyId] : [])),
        );
        const items = orderedEntries.map((entry) =>
            this.toFeedItem(entry, readStateByStoryId.get(entry.storyId ?? "")),
        );

        return {
            items,
            nextCursor: hasNext ? String(offset + input.limit) : null,
        };
    }


    async search(input: SearchQuery): Promise<SearchPage> {
        const parsed = {
            text: input.text?.trim() ?? "",
            sourceId: input.sourceId,
            publishedAfter: input.publishedAfter
                ? new Date(input.publishedAfter)
                : null,
            publishedBefore: input.publishedBefore
                ? new Date(input.publishedBefore)
                : null,
            cursor: parseCursor(input.cursor),
            limit: Number(input.limit ?? 20),
            labelIds: parseIdList(input.labelIds),
            topicIds: parseIdList(input.topicIds),
            author: input.author?.trim() ?? "",
            contentKind: input.contentKind,
            assetStatus: input.assetStatus,
            readStatus: input.readStatus,
        };
        if (
            (parsed.publishedAfter && Number.isNaN(parsed.publishedAfter.getTime()))
            || (parsed.publishedBefore && Number.isNaN(parsed.publishedBefore.getTime()))
        ) {
            throw new Error("Search date filters must be valid ISO timestamps.");
        }
        const matchQuery = toFtsMatchQuery(parsed.text);
        const hasText = matchQuery !== null;

        const conditions: string[] = [];
        const parameters: unknown[] = [];
        if (matchQuery) {
            conditions.push("entry_search MATCH ?");
            parameters.push(matchQuery);
        }
        if (parsed.sourceId) {
            conditions.push("e.sourceInstanceId = ?");
            parameters.push(parsed.sourceId);
        }
        if (parsed.publishedAfter) {
            conditions.push("r.sourcePublishedAt >= ?");
            parameters.push(parsed.publishedAfter.getTime());
        }
        if (parsed.publishedBefore) {
            conditions.push("r.sourcePublishedAt <= ?");
            parameters.push(parsed.publishedBefore.getTime());
        }
        // Saved View filters (ADR-0009 decision 5): any-of semantics on
        // Story-level labels / active Topic membership.
        if (parsed.labelIds.length > 0) {
            conditions.push(
                `EXISTS (SELECT 1 FROM LabelAssignment la WHERE la.targetType = 'story' AND la.targetId = e.storyId AND la.labelId IN (${parsed.labelIds.map(() => "?").join(", ")}))`,
            );
            parameters.push(...parsed.labelIds);
        }
        if (parsed.topicIds.length > 0) {
            conditions.push(
                `EXISTS (SELECT 1 FROM TopicMembership tm JOIN TopicMembershipRevision tmr ON tmr.id = tm.currentRevisionId WHERE tm.storyId = e.storyId AND tmr.tombstone = 0 AND tm.topicId IN (${parsed.topicIds.map(() => "?").join(", ")}))`,
            );
            parameters.push(...parsed.topicIds);
        }
        // LIB-001：作者匹配发布者的 name 或 handle；没有发布者的条目在 SQL 里是 NULL，
        // 不会命中任何作者条件。
        if (parsed.author) {
            const pattern = `%${escapeLikePattern(parsed.author)}%`;
            conditions.push(
                "(json_extract(r.publisherJson, '$.name') LIKE ? ESCAPE '\\' OR json_extract(r.publisherJson, '$.handle') LIKE ? ESCAPE '\\')",
            );
            parameters.push(pattern, pattern);
        }
        if (parsed.contentKind) {
            conditions.push("r.contentKind = ?");
            parameters.push(parsed.contentKind);
        }
        // 录入状态取当前 Revision 的媒体状态：任一资产处于该状态即命中。
        if (parsed.assetStatus) {
            conditions.push(
                "EXISTS (SELECT 1 FROM Asset a WHERE a.entryRevisionId = r.id AND a.status = ?)",
            );
            parameters.push(parsed.assetStatus);
        }
        if (parsed.readStatus) {
            conditions.push(readStatusSqlCondition(parsed.readStatus));
        }
        const fromClause = hasText
            ? "FROM entry_search JOIN Entry e ON e.id = entry_search.entry_id"
            : "FROM Entry e";
        const rankSelect = hasText ? "bm25(entry_search)" : "0.0";
        const whereClause = conditions.length > 0
            ? `WHERE ${conditions.join(" AND ")}`
            : "";
        const orderClause = hasText
            ? "ORDER BY rank ASC, e.updatedAt DESC"
            : "ORDER BY e.updatedAt DESC";
        parameters.push(parsed.limit + 1, parsed.cursor);
        const rows = await this.prisma.$queryRawUnsafe<Array<{
            entryId: string;
            storyId: string;
            storyKind: string;
            title: string;
            summary: string | null;
            sourceId: string;
            sourceName: string;
            sourceKind: string;
            revisionId: string;
            publishedAt: string | null;
            producer: string | null;
            storyCurrentRevisionId: string | null;
            readLastSeenRevisionId: string | null;
            readLastSeenAt: string | Date | null;
            rank: number;
        }>>(
            `
                SELECT
                    e.id AS entryId,
                    e.storyId AS storyId,
                    story.kind AS storyKind,
                    r.title AS title,
                    r.summary AS summary,
                    s.id AS sourceId,
                    s.name AS sourceName,
                    s.kind AS sourceKind,
                    r.id AS revisionId,
                    r.sourcePublishedAt AS publishedAt,
                    storyRevision.producer AS producer,
                    story.currentRevisionId AS storyCurrentRevisionId,
                    rs.lastSeenRevisionId AS readLastSeenRevisionId,
                    rs.lastSeenAt AS readLastSeenAt,
                    ${rankSelect} AS rank
                ${fromClause}
                JOIN EntryRevision r ON r.id = e.currentRevisionId
                JOIN SourceInstance s ON s.id = e.sourceInstanceId
                JOIN Story story ON story.id = e.storyId
                LEFT JOIN StoryRevision storyRevision ON storyRevision.id = story.currentRevisionId
                LEFT JOIN StoryReadState rs ON rs.storyId = e.storyId
                ${whereClause}
                ${orderClause}
                LIMIT ? OFFSET ?
            `,
            ...parameters,
        );
        const hasNext = rows.length > parsed.limit;
        const items = await Promise.all(
            rows.slice(0, parsed.limit).map(async (row) => ({
                ...this.toFeedItemFromSearchRow(row),
                assets: await this.assetsForRevision(row.revisionId),
                rank: row.rank,
            })),
        );

        return {
            items,
            nextCursor: hasNext ? String(parsed.cursor + parsed.limit) : null,
        };
    }


    protected entryInclude() {
        return {
            sourceInstance: true,
            story: {
                include: {
                    currentRevision: true,
                },
            },
            currentRevision: {
                include: { assets: true },
            },
        } satisfies Prisma.EntryInclude;
    }

    protected async loadReadStatesByStoryIds(
        storyIds: readonly string[],
    ): Promise<Map<string, StoryReadStateRowLike>> {
        const uniqueStoryIds = [...new Set(storyIds)];
        if (uniqueStoryIds.length === 0) {
            return new Map();
        }
        const rows = await this.prisma.storyReadState.findMany({
            where: { storyId: { in: uniqueStoryIds } },
            select: { storyId: true, lastSeenRevisionId: true, lastSeenAt: true },
        });
        return new Map(rows.map((row) => [row.storyId, row]));
    }

    protected toFeedItem(
        entry: Prisma.EntryGetPayload<{ include: ReturnType<PrismaSearchAdapter["entryInclude"]> }>,
        readStateRow?: StoryReadStateRowLike | null,
    ): FeedItem {
        if (!entry.currentRevision || !entry.story?.currentRevision) {
            throw new Error(`Entry ${entry.id} is missing its current projection.`);
        }
        return {
            storyId: entry.story.id,
            storyKind: entry.story.kind as "event" | "document" | "media" | "thread",
            title: entry.story.currentRevision.title,
            summary: entry.story.currentRevision.summary,
            entryId: entry.id,
            sourceId: entry.sourceInstance.id,
            sourceName: entry.sourceInstance.name,
            sourceKind: sourceKindSchema.parse(entry.sourceInstance.kind),
            revisionId: entry.currentRevision.id,
            publishedAt: entry.currentRevision.sourcePublishedAt?.toISOString() ?? null,
            // Story 当前 Revision 的写入者，与 search 路径同义（ADR-0028）。
            producer: entry.story.currentRevision.producer,
            assets: entry.currentRevision.assets.map((asset) => this.toAssetSnapshot(asset)),
            readState: toStoryReadStateSnapshot(
                entry.story.id,
                entry.story.currentRevisionId,
                readStateRow,
            ),
        };
    }

    protected async assetsForRevision(revisionId: string) {
        const assets = await this.prisma.asset.findMany({
            where: { entryRevisionId: revisionId },
        });
        return assets.map((asset) => this.toAssetSnapshot(asset));
    }


    protected toFeedItemFromSearchRow(row: {
        entryId: string;
        storyId: string;
        storyKind: string;
        title: string;
        summary: string | null;
        sourceId: string;
        sourceName: string;
        sourceKind: string;
        revisionId: string;
        publishedAt: string | null;
        producer: string | null;
        storyCurrentRevisionId: string | null;
        readLastSeenRevisionId: string | null;
        readLastSeenAt: string | Date | null;
    }): Omit<FeedItem, "assets"> {
        return {
            storyId: row.storyId,
            storyKind: row.storyKind as "event" | "document" | "media" | "thread",
            title: row.title,
            summary: row.summary,
            entryId: row.entryId,
            sourceId: row.sourceId,
            sourceName: row.sourceName,
            sourceKind: sourceKindSchema.parse(row.sourceKind),
            revisionId: row.revisionId,
            publishedAt: row.publishedAt
                ? new Date(row.publishedAt).toISOString()
                : null,
            // 历史壳可能没有当前 Revision，此时 producer 按 null 投影。
            producer: row.producer ?? null,
            readState: toStoryReadStateSnapshot(
                row.storyId,
                row.storyCurrentRevisionId,
                row.readLastSeenRevisionId
                    ? {
                        lastSeenRevisionId: row.readLastSeenRevisionId,
                        lastSeenAt: row.readLastSeenAt!,
                    }
                    : null,
            ),
        };
    }


}
