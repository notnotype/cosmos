import type { LabelDetail, LabelItem, LabelList } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { LabelConflictError, LabelNotFoundError, type TargetType } from "../../../shared/primitives/index.js";
import { isUniqueConstraintError } from "../../../shared/storage/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import type { OrganizeTargetReaderPort } from "../ports/organize.port.js";

export class PrismaLabelsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly targetReader: OrganizeTargetReaderPort,
    ) {}

    async label(labelId: string): Promise<LabelDetail | null> {
        const label = await this.prisma.label.findUnique({
            where: { id: labelId },
        });
        if (!label) {
            return null;
        }
        const assignments = await this.prisma.labelAssignment.findMany({
            where: { labelId },
            orderBy: { createdAt: "asc" },
        });
        const group = (type: string) => assignments
            .filter((assignment) => assignment.targetType === type)
            .map((assignment) => assignment.targetId);
        const [storyIds, entryIds, topicIds] = [
            group("story"),
            group("entry"),
            group("topic"),
        ];
        const [stories, entries, topics] = await Promise.all([
            this.prisma.story.findMany({
                where: { id: { in: storyIds } },
                include: { currentRevision: { select: { title: true } } },
            }),
            this.prisma.entry.findMany({
                where: { id: { in: entryIds } },
                include: { currentRevision: { select: { title: true } } },
            }),
            this.prisma.topic.findMany({
                where: { id: { in: topicIds } },
                include: { currentRevision: { select: { title: true } } },
            }),
        ]);
        const storyTitles = new Map(stories.map((story) => [story.id, story.currentRevision?.title ?? ""]));
        const entryTitles = new Map(entries.map((entry) => [entry.id, entry.currentRevision?.title ?? ""]));
        const topicTitles = new Map(topics.map((topic) => [topic.id, topic.currentRevision?.title ?? ""]));
        return {
            id: label.id,
            name: label.name,
            createdAt: label.createdAt.toISOString(),
            updatedAt: label.updatedAt.toISOString(),
            assignedStories: storyIds.map((id) => ({ id, title: storyTitles.get(id) ?? "" })),
            assignedEntries: entryIds.map((id) => ({ id, title: entryTitles.get(id) ?? "" })),
            assignedTopics: topicIds.map((id) => ({ id, title: topicTitles.get(id) ?? "" })),
        };
    }



    async createLabel(input: { name: string }): Promise<LabelItem> {
        const name = input.name.trim();
        const label = await this.prisma.$transaction(async (tx) => {
            try {
                const created = await tx.label.create({ data: { name } });
                await appendDomainEventRaw(tx, {
                    type: "label.created.v1",
                    aggregateType: "Label",
                    aggregateId: created.id,
                    payload: { labelId: created.id, name },
                });
                return created;
            } catch (error) {
                if (isUniqueConstraintError(error)) {
                    throw new LabelConflictError(`Label already exists: ${name}`);
                }
                throw error;
            }
        });
        return {
            id: label.id,
            name: label.name,
            assignedCount: 0,
            createdAt: label.createdAt.toISOString(),
            updatedAt: label.updatedAt.toISOString(),
        };
    }

    /**
     * 标签改名（Task 36 切片 E）。Label 是可变行而不是 revision 模型，所以这是原地改写；
     * `name` 有唯一约束，撞名沿用 createLabel 的同一档错误（LabelConflictError → 409），
     * 不另造一种「改名专用冲突」。
     */
    async updateLabel(input: { labelId: string; name: string }): Promise<LabelItem> {
        const existing = await this.prisma.label.findUnique({
            where: { id: input.labelId },
            select: { id: true },
        });
        if (!existing) {
            throw new LabelNotFoundError(input.labelId);
        }
        const name = input.name.trim();
        await this.prisma.$transaction(async (tx) => {
            try {
                await tx.label.update({
                    where: { id: input.labelId },
                    data: { name },
                });
            } catch (error) {
                if (isUniqueConstraintError(error)) {
                    throw new LabelConflictError(`Label already exists: ${name}`);
                }
                throw error;
            }
            await appendDomainEventRaw(tx, {
                type: "label.updated.v1",
                aggregateType: "Label",
                aggregateId: input.labelId,
                payload: { labelId: input.labelId, name },
            });
        });
        const updated = await this.prisma.label.findUnique({
            where: { id: input.labelId },
            include: { _count: { select: { assignments: true } } },
        });
        if (!updated) {
            throw new LabelNotFoundError(input.labelId);
        }
        return {
            id: updated.id,
            name: updated.name,
            assignedCount: updated._count.assignments,
            createdAt: updated.createdAt.toISOString(),
            updatedAt: updated.updatedAt.toISOString(),
        };
    }

    async listLabels(): Promise<LabelList> {
        const rows = await this.prisma.label.findMany({
            orderBy: { name: "asc" },
            include: {
                _count: { select: { assignments: true } },
            },
        });
        return {
            items: rows.map((label) => ({
                id: label.id,
                name: label.name,
                assignedCount: label._count.assignments,
                createdAt: label.createdAt.toISOString(),
                updatedAt: label.updatedAt.toISOString(),
            })),
        };
    }

    async deleteLabel(labelId: string): Promise<void> {
        const label = await this.prisma.label.findUnique({
            where: { id: labelId },
            select: { id: true },
        });
        if (!label) {
            throw new LabelNotFoundError(labelId);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.label.delete({ where: { id: labelId } });
            await appendDomainEventRaw(tx, {
                type: "label.deleted.v1",
                aggregateType: "Label",
                aggregateId: labelId,
                payload: { labelId },
            });
        });
    }

    async attachLabel(input: {
        labelId: string;
        targetType: TargetType;
        targetId: string;
    }): Promise<void> {
        const label = await this.prisma.label.findUnique({
            where: { id: input.labelId },
            select: { id: true },
        });
        if (!label) {
            throw new LabelNotFoundError(input.labelId);
        }
        const targetId = await this.targetReader.resolveTargetId(input.targetType, input.targetId);
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.labelAssignment.findUnique({
                where: {
                    labelId_targetType_targetId: {
                        labelId: input.labelId,
                        targetType: input.targetType,
                        targetId,
                    },
                },
                select: { id: true },
            });
            if (existing) {
                return;
            }
            await tx.labelAssignment.create({
                data: {
                    labelId: input.labelId,
                    targetType: input.targetType,
                    targetId,
                },
            });
            await appendDomainEventRaw(tx, {
                type: "label.assigned.v1",
                aggregateType: "Label",
                aggregateId: input.labelId,
                payload: {
                    labelId: input.labelId,
                    targetType: input.targetType,
                    targetId,
                },
            });
        });
    }

    async detachLabel(input: {
        labelId: string;
        targetType: TargetType;
        targetId: string;
    }): Promise<void> {
        const label = await this.prisma.label.findUnique({
            where: { id: input.labelId },
            select: { id: true },
        });
        if (!label) {
            throw new LabelNotFoundError(input.labelId);
        }
        const targetId = await this.targetReader.resolveTargetId(input.targetType, input.targetId);
        await this.prisma.$transaction(async (tx) => {
            const existing = await tx.labelAssignment.findUnique({
                where: {
                    labelId_targetType_targetId: {
                        labelId: input.labelId,
                        targetType: input.targetType,
                        targetId,
                    },
                },
                select: { id: true },
            });
            if (!existing) {
                return;
            }
            await tx.labelAssignment.delete({ where: { id: existing.id } });
            await appendDomainEventRaw(tx, {
                type: "label.unassigned.v1",
                aggregateType: "Label",
                aggregateId: input.labelId,
                payload: {
                    labelId: input.labelId,
                    targetType: input.targetType,
                    targetId,
                },
            });
        });
    }

}
