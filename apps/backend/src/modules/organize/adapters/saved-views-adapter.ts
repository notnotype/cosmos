import { readStatusFilterSchema, type ReadStatusFilter, type SavedView, type SavedViewList } from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import { SavedViewNotFoundError } from "../../../shared/primitives/index.js";
import { parseJson } from "../../../shared/storage/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";

function parseReadStatusFilter(value: string | null | undefined): ReadStatusFilter | null {
    if (value == null) {
        return null;
    }
    const parsed = readStatusFilterSchema.safeParse(value);
    return parsed.success ? parsed.data : null;
}

export function savedViewData(
    name: string,
    conditions: {
        text?: string | null;
        sourceId?: string | null;
        publishedAfter?: string | null;
        publishedBefore?: string | null;
        labelIds?: readonly string[] | null;
        topicIds?: readonly string[] | null;
        readStatus?: ReadStatusFilter | null;
    },
) {
    return {
        name: name.trim(),
        text: conditions.text?.trim() || null,
        sourceId: conditions.sourceId?.trim() || null,
        publishedAfter: conditions.publishedAfter ?? null,
        publishedBefore: conditions.publishedBefore ?? null,
        labelIdsJson: JSON.stringify(conditions.labelIds ?? []),
        topicIdsJson: JSON.stringify(conditions.topicIds ?? []),
        readStatus: parseReadStatusFilter(conditions.readStatus),
    };
}

export function toSavedView(row: {
    id: string;
    name: string;
    text: string | null;
    sourceId: string | null;
    publishedAfter: string | null;
    publishedBefore: string | null;
    labelIdsJson: string;
    topicIdsJson: string;
    readStatus?: string | null;
    createdAt: Date;
    updatedAt: Date;
}): SavedView {
    return {
        id: row.id,
        name: row.name,
        text: row.text,
        sourceId: row.sourceId,
        publishedAfter: row.publishedAfter,
        publishedBefore: row.publishedBefore,
        labelIds: parseJson<string[]>(row.labelIdsJson) ?? [],
        topicIds: parseJson<string[]>(row.topicIdsJson) ?? [],
        readStatus: parseReadStatusFilter(row.readStatus),
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}

export class PrismaSavedViewsAdapter {
    constructor(private readonly prisma: PrismaClient) {}

    async createSavedView(input: {
        name: string;
        conditions: {
            text?: string | null;
            sourceId?: string | null;
            publishedAfter?: string | null;
            publishedBefore?: string | null;
            labelIds?: readonly string[] | null;
            topicIds?: readonly string[] | null;
            readStatus?: ReadStatusFilter | null;
        };
    }): Promise<SavedView> {
        const data = savedViewData(input.name, input.conditions);
        const created = await this.prisma.$transaction(async (tx) => {
            const row = await tx.savedView.create({ data });
            await appendDomainEventRaw(tx, {
                type: "saved_view.created.v1",
                aggregateType: "SavedView",
                aggregateId: row.id,
                payload: { savedViewId: row.id, name: row.name },
            });
            return row;
        });
        return toSavedView(created);
    }

    async updateSavedView(input: {
        savedViewId: string;
        name: string;
        conditions: {
            text?: string | null;
            sourceId?: string | null;
            publishedAfter?: string | null;
            publishedBefore?: string | null;
            labelIds?: readonly string[] | null;
            topicIds?: readonly string[] | null;
            readStatus?: ReadStatusFilter | null;
        };
    }): Promise<SavedView | null> {
        const existing = await this.prisma.savedView.findUnique({
            where: { id: input.savedViewId },
            select: { id: true },
        });
        if (!existing) {
            throw new SavedViewNotFoundError(input.savedViewId);
        }
        const data = savedViewData(input.name, input.conditions);
        const updated = await this.prisma.$transaction(async (tx) => {
            const row = await tx.savedView.update({
                where: { id: input.savedViewId },
                data,
            });
            await appendDomainEventRaw(tx, {
                type: "saved_view.updated.v1",
                aggregateType: "SavedView",
                aggregateId: input.savedViewId,
                payload: { savedViewId: input.savedViewId, name: row.name },
            });
            return row;
        });
        return toSavedView(updated);
    }

    async deleteSavedView(savedViewId: string): Promise<void> {
        const existing = await this.prisma.savedView.findUnique({
            where: { id: savedViewId },
            select: { id: true },
        });
        if (!existing) {
            throw new SavedViewNotFoundError(savedViewId);
        }
        await this.prisma.$transaction(async (tx) => {
            await tx.savedView.delete({ where: { id: savedViewId } });
            await appendDomainEventRaw(tx, {
                type: "saved_view.deleted.v1",
                aggregateType: "SavedView",
                aggregateId: savedViewId,
                payload: { savedViewId },
            });
        });
    }

    async listSavedViews(): Promise<SavedViewList> {
        const rows = await this.prisma.savedView.findMany({
            orderBy: { createdAt: "asc" },
        });
        return { items: rows.map((row) => toSavedView(row)) };
    }

    // ------------------------------------------------------------------
    // Configurable dashboard (ADR-0010). Block config is validated against
    // the contracts whitelist at this boundary too: the API already rejects
    // mismatches as 400s, so a ZodError escaping from here means a bug.
    // ------------------------------------------------------------------


}
