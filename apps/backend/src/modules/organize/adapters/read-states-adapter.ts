import type {
    BatchMarkStoriesReadResult,
    ExportedStoryReadState,
    ReadStateList,
    StoryReadStateSnapshot,
} from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { StoryNotFoundError, toStoryReadStateSnapshot } from "../../../shared/primitives/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import type { OrganizeTargetReaderPort } from "../ports/organize.port.js";

class ReadStateValidationError extends Error {
    readonly code = "validation" as const;

    constructor(message: string) {
        super(message);
        this.name = "ReadStateValidationError";
    }
}

export class PrismaReadStatesAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly targetReader: OrganizeTargetReaderPort,
    ) {}

    async markStoryRead(input: { storyId: string; revisionId?: string }): Promise<StoryReadStateSnapshot> {
        const target = await this.targetReader.resolveStoryCurrentRevisionId(input.storyId);
        if (!target) {
            throw new StoryNotFoundError(input.storyId);
        }
        if (input.revisionId !== undefined) {
            const revision = await this.prisma.storyRevision.findFirst({
                where: { id: input.revisionId, storyId: target.storyId },
                select: { id: true },
            });
            if (!revision) {
                throw new ReadStateValidationError(
                    `Story revision ${input.revisionId} does not belong to Story ${target.storyId}`,
                );
            }
        } else if (target.currentRevisionId === null) {
            throw new ReadStateValidationError(`Story has no current revision: ${target.storyId}`);
        }
        const targetRevisionId = input.revisionId ?? target.currentRevisionId!;

        const saved = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.storyReadState.findUnique({
                where: { storyId: target.storyId },
            });
            if (existing && existing.lastSeenRevisionId === targetRevisionId) {
                return existing;
            }
            const now = new Date();
            const row = await tx.storyReadState.upsert({
                where: { storyId: target.storyId },
                create: {
                    storyId: target.storyId,
                    lastSeenRevisionId: targetRevisionId,
                    lastSeenAt: now,
                },
                update: {
                    lastSeenRevisionId: targetRevisionId,
                    lastSeenAt: now,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "read_state.marked_read.v1",
                aggregateType: "Story",
                aggregateId: target.storyId,
                payload: {
                    storyId: target.storyId,
                    lastSeenRevisionId: targetRevisionId,
                    previousRevisionId: existing?.lastSeenRevisionId ?? null,
                },
            });
            return row;
        });

        return toStoryReadStateSnapshot(target.storyId, target.currentRevisionId, saved);
    }

    async markStoryUnread(input: { storyId: string }): Promise<StoryReadStateSnapshot> {
        const target = await this.targetReader.resolveStoryCurrentRevisionId(input.storyId);
        if (!target) {
            throw new StoryNotFoundError(input.storyId);
        }
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.storyReadState.findUnique({
                where: { storyId: target.storyId },
            });
            if (!existing) {
                return;
            }
            await tx.storyReadState.delete({ where: { id: existing.id } });
            await appendDomainEventRaw(tx, {
                type: "read_state.marked_unread.v1",
                aggregateType: "Story",
                aggregateId: target.storyId,
                payload: {
                    storyId: target.storyId,
                    previousRevisionId: existing.lastSeenRevisionId,
                },
            });
        });
        return toStoryReadStateSnapshot(target.storyId, target.currentRevisionId, null);
    }

    async batchMarkStoriesRead(input: { storyIds: readonly string[] }): Promise<BatchMarkStoriesReadResult> {
        const uniqueInputIds: string[] = [];
        const seenInput = new Set<string>();
        for (const id of input.storyIds) {
            if (!seenInput.has(id)) {
                seenInput.add(id);
                uniqueInputIds.push(id);
            }
        }
        if (uniqueInputIds.length === 0) {
            return { items: [], updatedCount: 0 };
        }

        const resolved = await this.targetReader.resolveStoryCurrentRevisionIds(uniqueInputIds);
        const targets: { storyId: string; currentRevisionId: string }[] = [];
        const seenCanonical = new Set<string>();
        for (const id of uniqueInputIds) {
            const target = resolved.get(id);
            if (!target || target.currentRevisionId === null || seenCanonical.has(target.storyId)) {
                continue;
            }
            seenCanonical.add(target.storyId);
            targets.push({ storyId: target.storyId, currentRevisionId: target.currentRevisionId });
        }
        if (targets.length === 0) {
            return { items: [], updatedCount: 0 };
        }

        return this.prisma.$transaction(async (tx) => {
            const existingRows = await tx.storyReadState.findMany({
                where: { storyId: { in: targets.map((t) => t.storyId) } },
            });
            const existingByStoryId = new Map(existingRows.map((row) => [row.storyId, row]));
            const items: StoryReadStateSnapshot[] = [];
            const changedStoryIds: string[] = [];
            let updatedCount = 0;
            const now = new Date();

            for (const target of targets) {
                const existing = existingByStoryId.get(target.storyId);
                if (existing && existing.lastSeenRevisionId === target.currentRevisionId) {
                    items.push(toStoryReadStateSnapshot(target.storyId, target.currentRevisionId, existing));
                    continue;
                }
                const saved = await tx.storyReadState.upsert({
                    where: { storyId: target.storyId },
                    create: {
                        storyId: target.storyId,
                        lastSeenRevisionId: target.currentRevisionId,
                        lastSeenAt: now,
                    },
                    update: {
                        lastSeenRevisionId: target.currentRevisionId,
                        lastSeenAt: now,
                    },
                });
                updatedCount += 1;
                changedStoryIds.push(target.storyId);
                items.push(toStoryReadStateSnapshot(target.storyId, target.currentRevisionId, saved));
            }

            if (updatedCount > 0) {
                await appendDomainEventRaw(tx, {
                    type: "read_state.batch_marked_read.v1",
                    aggregateType: "Story",
                    aggregateId: changedStoryIds[0]!,
                    payload: {
                        storyIds: changedStoryIds,
                        count: updatedCount,
                    },
                });
            }

            return { items, updatedCount };
        });
    }

    async listReadStates(input?: { storyIds?: readonly string[] }): Promise<ReadStateList> {
        if (input?.storyIds !== undefined) {
            const uniqueInputIds: string[] = [];
            const seenInput = new Set<string>();
            for (const id of input.storyIds) {
                if (!seenInput.has(id)) {
                    seenInput.add(id);
                    uniqueInputIds.push(id);
                }
            }
            if (uniqueInputIds.length === 0) {
                return { items: [] };
            }

            const resolved = await this.targetReader.resolveStoryCurrentRevisionIds(uniqueInputIds);
            const targets: { storyId: string; currentRevisionId: string | null }[] = [];
            const seenCanonical = new Set<string>();
            for (const id of uniqueInputIds) {
                const target = resolved.get(id);
                if (!target || seenCanonical.has(target.storyId)) {
                    continue;
                }
                seenCanonical.add(target.storyId);
                targets.push(target);
            }
            if (targets.length === 0) {
                return { items: [] };
            }

            const rows = await this.prisma.storyReadState.findMany({
                where: { storyId: { in: targets.map((t) => t.storyId) } },
            });
            const rowByStoryId = new Map(rows.map((row) => [row.storyId, row]));
            return {
                items: targets.map((target) =>
                    toStoryReadStateSnapshot(
                        target.storyId,
                        target.currentRevisionId,
                        rowByStoryId.get(target.storyId) ?? null,
                    ),
                ),
            };
        }

        const rows = await this.prisma.storyReadState.findMany({
            orderBy: [{ lastSeenAt: "desc" }, { storyId: "asc" }],
        });
        if (rows.length === 0) {
            return { items: [] };
        }
        const stories = await this.prisma.story.findMany({
            where: { id: { in: rows.map((row) => row.storyId) } },
            select: { id: true, currentRevisionId: true },
        });
        const currentRevisionByStoryId = new Map(stories.map((story) => [story.id, story.currentRevisionId]));
        return {
            items: rows.map((row) =>
                toStoryReadStateSnapshot(
                    row.storyId,
                    currentRevisionByStoryId.get(row.storyId) ?? null,
                    row,
                ),
            ),
        };
    }

    async listAllReadStatesForExport(): Promise<readonly ExportedStoryReadState[]> {
        const rows = await this.prisma.storyReadState.findMany({
            orderBy: { storyId: "asc" },
        });
        return rows.map((row) => ({
            storyId: row.storyId,
            lastSeenRevisionId: row.lastSeenRevisionId,
            lastSeenAt: row.lastSeenAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
        }));
    }
}
