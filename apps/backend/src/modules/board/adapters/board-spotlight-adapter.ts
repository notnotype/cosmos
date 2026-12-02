import type {
    SpotlightPlacement,
    SpotlightPlacementList,
} from "@cosmos/api-views";
import type { PrismaClient } from "@prisma/client";
import {
    ArtifactNotFoundError,
    BoardNotFoundError,
    SpotlightPlacementNotFoundError,
    StoryNotFoundError,
    TopicNotFoundError,
    WorkspaceNotFoundError,
    type SpotlightTargetType,
} from "../../../shared/primitives/index.js";
import { appendDomainEventRaw } from "../../workflow/index.js";
import type { BoardTargetReaderPort } from "../ports/board.port.js";
import { toSpotlightPlacement } from "./board-helpers.js";

export async function listSpotlightPlacementsWithReader(
    prisma: PrismaClient,
    targetReader: BoardTargetReaderPort,
    query: {
        boardId?: string | null;
    } = {},
): Promise<SpotlightPlacementList> {
    const rows = await prisma.spotlightPlacement.findMany({
        where: query.boardId ? { boardId: query.boardId } : undefined,
        orderBy: { createdAt: "asc" },
    });
    const storyIds = rows
        .filter((row) => row.targetType === "story")
        .map((row) => row.targetId);
    const topicIds = rows
        .filter((row) => row.targetType === "topic")
        .map((row) => row.targetId);
    const artifactIds = [
        ...new Set(
            rows
                .filter((row) => row.targetType === "artifact")
                .map((row) => row.targetId),
        ),
    ];
    const workspaceIds = [
        ...new Set(
            rows
                .filter((row) => row.targetType === "workspace")
                .map((row) => row.targetId),
        ),
    ];
    const [stories, topics, artifactMetadata, workspaceMetadata] = await Promise.all([
        prisma.story.findMany({
            where: { id: { in: storyIds } },
            include: { currentRevision: { select: { title: true } } },
        }),
        prisma.topic.findMany({
            where: { id: { in: topicIds } },
            include: { currentRevision: { select: { title: true } } },
        }),
        artifactIds.length === 0
            ? Promise.resolve(new Map<string, { title: string | null; storyId: string }>())
            : targetReader.loadArtifactSpotlightMetadata(artifactIds),
        workspaceIds.length === 0
            ? Promise.resolve(new Map<string, { title: string }>())
            : targetReader.loadWorkspaceSpotlightMetadata(workspaceIds),
    ]);
    const storyTitles = new Map(
        stories.map((story) => [story.id, story.currentRevision?.title ?? null]),
    );
    const topicTitles = new Map(
        topics.map((topic) => [topic.id, topic.currentRevision?.title ?? null]),
    );
    return {
        items: rows.map((row) => {
            if (row.targetType === "story") {
                return toSpotlightPlacement(row, storyTitles.get(row.targetId) ?? null, null);
            }
            if (row.targetType === "topic") {
                return toSpotlightPlacement(row, topicTitles.get(row.targetId) ?? null, null);
            }
            if (row.targetType === "artifact") {
                const meta = artifactMetadata.get(row.targetId);
                return toSpotlightPlacement(row, meta?.title ?? null, meta?.storyId ?? null);
            }
            if (row.targetType === "workspace") {
                const meta = workspaceMetadata.get(row.targetId);
                return toSpotlightPlacement(row, meta?.title ?? null, null);
            }
            return toSpotlightPlacement(row, null, null);
        }),
    };
}

export async function createSpotlightPlacementWithReader(
    prisma: PrismaClient,
    targetReader: BoardTargetReaderPort,
    input: {
        boardId: string;
        targetType: SpotlightTargetType;
        targetId: string;
        reason?: string | null;
        actor?: string | null;
    },
): Promise<SpotlightPlacement> {
    let canonicalTargetId: string | null = null;
    let resolvedArtifact: { artifactId: string; storyId: string; title: string | null } | null = null;
    let resolvedWorkspace: { workspaceId: string; title: string } | null = null;
    if (input.targetType === "story") {
        canonicalTargetId = await targetReader.resolveCanonicalStoryId(input.targetId);
        if (!canonicalTargetId) {
            throw new StoryNotFoundError(input.targetId);
        }
    } else if (input.targetType === "topic") {
        canonicalTargetId = await targetReader.resolveCanonicalTopicId(input.targetId);
        if (!canonicalTargetId) {
            throw new TopicNotFoundError(input.targetId);
        }
    } else if (input.targetType === "artifact") {
        resolvedArtifact = await targetReader.resolveArtifactTarget(input.targetId);
        if (!resolvedArtifact) {
            throw new ArtifactNotFoundError(input.targetId);
        }
        canonicalTargetId = resolvedArtifact.artifactId;
    } else if (input.targetType === "workspace") {
        resolvedWorkspace = await targetReader.resolveWorkspaceTarget(input.targetId);
        if (!resolvedWorkspace) {
            throw new WorkspaceNotFoundError(input.targetId);
        }
        canonicalTargetId = resolvedWorkspace.workspaceId;
    } else {
        throw new Error(`Unsupported spotlight target type: ${String(input.targetType)}`);
    }
    const row = await prisma.$transaction(async (tx) => {
        const board = await tx.board.findUnique({
            where: { id: input.boardId },
            select: { id: true },
        });
        if (!board) {
            throw new BoardNotFoundError(input.boardId);
        }
        const existing = await tx.spotlightPlacement.findUnique({
            where: {
                boardId_targetType_targetId: {
                    boardId: input.boardId,
                    targetType: input.targetType,
                    targetId: canonicalTargetId,
                },
            },
        });
        // Pinning the same target on the same board is an idempotent no-op.
        if (existing) {
            return existing;
        }
        const created = await tx.spotlightPlacement.create({
            data: {
                boardId: input.boardId,
                targetType: input.targetType,
                targetId: canonicalTargetId,
                source: "manual",
                reason: input.reason ?? null,
                actorJson: input.actor == null ? null : JSON.stringify(input.actor),
            },
        });
        await appendDomainEventRaw(tx, {
            type: "spotlight.placement_created.v1",
            aggregateType: "SpotlightPlacement",
            aggregateId: created.id,
            payload: {
                placementId: created.id,
                boardId: created.boardId,
                targetType: created.targetType,
                targetId: created.targetId,
            },
        });
        return created;
    });
    if (resolvedArtifact) {
        return toSpotlightPlacement(row, resolvedArtifact.title, resolvedArtifact.storyId);
    }
    if (resolvedWorkspace) {
        return toSpotlightPlacement(row, resolvedWorkspace.title, null);
    }
    const targetTitle = await targetReader.loadSpotlightTargetTitle(
        row.targetType,
        row.targetId,
    );
    return toSpotlightPlacement(row, targetTitle, null);
}

export async function deleteSpotlightPlacementWithPrisma(
    prisma: PrismaClient,
    placementId: string,
): Promise<void> {
    await prisma.$transaction(async (tx) => {
        const existing = await tx.spotlightPlacement.findUnique({
            where: { id: placementId },
            select: { id: true },
        });
        if (!existing) {
            throw new SpotlightPlacementNotFoundError(placementId);
        }
        await tx.spotlightPlacement.delete({ where: { id: placementId } });
        await appendDomainEventRaw(tx, {
            type: "spotlight.placement_deleted.v1",
            aggregateType: "SpotlightPlacement",
            aggregateId: placementId,
            payload: { placementId },
        });
    });
}
