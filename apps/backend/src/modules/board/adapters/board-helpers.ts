import { blockConfigSchemaFor, type BoardBlock, type SpotlightPlacement } from "@cosmos/api-views";
import { parseJson } from "../../../shared/storage/index.js";

export function toBoardBlock(row: {
    id: string;
    sectionId: string;
    type: string;
    configJson: string;
    position: number;
    visible: boolean;
    createdAt: Date;
    updatedAt: Date;
}): BoardBlock {
    const parsed = parseJson<unknown>(row.configJson);
    const config = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    return {
        id: row.id,
        sectionId: row.sectionId,
        type: row.type,
        config,
        position: row.position,
        visible: row.visible,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}

export function stringifyBlockConfig(type: string, config: Record<string, unknown>): string {
    const schema = blockConfigSchemaFor(type);
    if (!schema) {
        throw new Error(`Unknown board block type: ${type}`);
    }
    return JSON.stringify(schema.parse(config));
}

export function toSpotlightPlacement(
    row: {
        id: string;
        boardId: string;
        targetType: string;
        targetId: string;
        source: string;
        reason: string | null;
        actorJson: string | null;
        expiresAt: Date | null;
        createdAt: Date;
        updatedAt: Date;
    },
    targetTitle: string | null,
    targetStoryId: string | null = null,
): SpotlightPlacement {
    return {
        id: row.id,
        boardId: row.boardId,
        targetType: row.targetType,
        targetId: row.targetId,
        source: row.source,
        reason: row.reason,
        actor: row.actorJson == null ? null : parseJson<string>(row.actorJson),
        expiresAt: row.expiresAt?.toISOString() ?? null,
        targetTitle,
        targetStoryId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    };
}
