import type { Annotation, AnnotationList } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { AnnotationNotFoundError, type TargetType } from "../../../shared/primitives/index.js";
import { parseJson } from "../../../shared/storage/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import type { OrganizeTargetReaderPort } from "../ports/organize.port.js";

export class PrismaAnnotationsAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly targetReader: OrganizeTargetReaderPort,
    ) {}

    toAnnotation(row: {
        id: string;
        targetType: string;
        targetId: string;
        targetRevisionId: string | null;
        quote: string | null;
        body: string;
        evidence: string | null;
        actorJson: string | null;
        createdAt: Date;
        updatedAt: Date;
    }, targetTitle: string | null = null): Annotation {
        return {
            id: row.id,
            targetType: row.targetType,
            targetId: row.targetId,
            targetRevisionId: row.targetRevisionId,
            quote: row.quote,
            body: row.body,
            evidence: row.evidence,
            actor: row.actorJson == null ? null : parseJson<string>(row.actorJson),
            createdAt: row.createdAt.toISOString(),
            updatedAt: row.updatedAt.toISOString(),
            targetTitle,
        };
    }


    async listAllAnnotations(): Promise<readonly Annotation[]> {
        const rows = await this.prisma.annotation.findMany({ orderBy: { id: "asc" } });
        return rows.map((row) => this.toAnnotation(row));
    }

    async createAnnotation(input: {
        targetType: TargetType;
        targetId: string;
        body: string;
        quote?: string | null;
        evidence?: string | null;
        actor?: string | null;
    }): Promise<Annotation> {
        const targetId = await this.targetReader.resolveTargetId(input.targetType, input.targetId);
        // An annotation captures the target revision it was written against, so
        // a later target update does not silently re-point the note (ADR-0009
        // decision 4). Story targets use their current StoryRevision.
        const targetRevisionId = input.targetType === "story"
            ? (await this.prisma.story.findUnique({
                where: { id: targetId },
                select: { currentRevisionId: true },
            }))?.currentRevisionId ?? null
            : null;
        const annotation = await this.prisma.$transaction(async (tx) => {
            const created = await tx.annotation.create({
                data: {
                    targetType: input.targetType,
                    targetId,
                    targetRevisionId,
                    quote: input.quote?.trim() || null,
                    body: input.body,
                    evidence: input.evidence?.trim() || null,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                },
            });
            await appendDomainEventRaw(tx, {
                type: "annotation.created.v1",
                aggregateType: "Annotation",
                aggregateId: created.id,
                payload: {
                    annotationId: created.id,
                    targetType: input.targetType,
                    targetId,
                    targetRevisionId,
                },
            });
            return created;
        });
        return this.toAnnotation(annotation);
    }

    async updateAnnotation(input: {
        annotationId: string;
        body: string;
        quote?: string | null;
        evidence?: string | null;
        actor?: string | null;
    }): Promise<Annotation | null> {
        const existing = await this.prisma.annotation.findUnique({
            where: { id: input.annotationId },
        });
        if (!existing) {
            throw new AnnotationNotFoundError(input.annotationId);
        }
        const annotation = await this.prisma.$transaction(async (tx) => {
            const updated = await tx.annotation.update({
                where: { id: input.annotationId },
                data: {
                    body: input.body,
                    quote: input.quote?.trim() || null,
                    evidence: input.evidence?.trim() || null,
                    actorJson: input.actor == null ? null : JSON.stringify(input.actor),
                },
            });
            await appendDomainEventRaw(tx, {
                type: "annotation.updated.v1",
                aggregateType: "Annotation",
                aggregateId: input.annotationId,
                payload: {
                    annotationId: input.annotationId,
                    targetType: existing.targetType,
                    targetId: existing.targetId,
                },
            });
            return updated;
        });
        return this.toAnnotation(annotation);
    }

    async deleteAnnotation(annotationId: string): Promise<void> {
        const existing = await this.prisma.annotation.findUnique({
            where: { id: annotationId },
            select: { id: true, targetType: true, targetId: true },
        });
        if (!existing) {
            throw new AnnotationNotFoundError(annotationId);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.annotation.delete({ where: { id: annotationId } });
            await appendDomainEventRaw(tx, {
                type: "annotation.deleted.v1",
                aggregateType: "Annotation",
                aggregateId: annotationId,
                payload: {
                    annotationId,
                    targetType: existing.targetType,
                    targetId: existing.targetId,
                },
            });
        });
    }

    /**
     * 批注查询。不给目标表示「我的全部批注」，用于整理页的批注分区——
     * 扩展前必须带 targetType + targetId，因此无法回答「我写过哪些批注」。
     * 给了目标时行为与扩展前一致（含别名解析）。
     */
    async listAnnotations(input: {
        targetType?: TargetType;
        targetId?: string;
    }): Promise<AnnotationList> {
        const where = input.targetType !== undefined && input.targetId !== undefined
            ? {
                targetType: input.targetType,
                targetId: await this.targetReader.resolveTargetId(input.targetType, input.targetId),
            }
            : {};
        const rows = await this.prisma.annotation.findMany({
            where,
            orderBy: { createdAt: "asc" },
        });
        // 跨目标列表要能直接渲染「挂在什么上」；只带 id 的话界面只能显示目标类型。
        const titleByTarget = await this.targetReader.resolveTargetTitles(rows);
        return {
            items: rows.map((row) => this.toAnnotation(
                row,
                titleByTarget.get(`${row.targetType}:${row.targetId}`) ?? null,
            )),
        };
    }

}
