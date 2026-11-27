import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    EntityNotFoundError,
    EntityRelationConflictError,
    EntityRevisionConflictError,
} from "@cosmos/backend";
import { EntitiesController } from "../../../src/modules/entities/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function entityDetailFixture() {
    return {
        entity: { id: "entity-a", revisionId: "rev-e-1", type: "person", name: "Jeff Dean" },
        aliases: ["Jeffrey Dean"],
        stories: [{
            storyId: "story-a", producer: "human", producerVersion: null,
            confidence: 1, evidence: null, actor: "user", reason: null,
        }],
        relations: [{
            fromEntityId: "entity-a", toEntityId: "entity-b", relationType: "founded",
            producer: "human", producerVersion: null, confidence: 0.9, evidence: null, actor: null, reason: null,
        }],
    };
}

function makeController(port: Record<string, unknown>) {
    return withPipes(new EntitiesController(port as never));
}

describe("EntitiesController orchestration", () => {
    it("creates an entity and links stories", async () => {
        const port = {
            createEntity: vi.fn().mockResolvedValue(entityDetailFixture()),
            linkStoryEntity: vi.fn().mockResolvedValue(entityDetailFixture()),
        };
        const ctrl = makeController(port);
        await expect(ctrl.createEntity({ name: "Jeff Dean", type: "person", alias: "Jeffrey Dean", actor: "user" } as never))
            .resolves.toMatchObject({ entity: { id: "entity-a" } });
        expect(port.createEntity).toHaveBeenCalledWith({
            name: "Jeff Dean", type: "person", alias: "Jeffrey Dean", actor: "user", reason: null,
        });

        await expect(ctrl.linkStoryEntity({ storyId: "story-a", entityId: "entity-a" } as never))
            .resolves.toMatchObject({ entity: { id: "entity-a" } });
        expect(port.linkStoryEntity).toHaveBeenCalledWith({
            storyId: "story-a", entityId: "entity-a",
            producer: null, producerVersion: null, confidence: null, evidence: null, actor: null, reason: null,
        });
    });

    it("maps missing entity to 404, conflicts to 409 and malformed commands to 400", async () => {
        await expect(makeController({ entity: vi.fn().mockResolvedValue(null) }).entity("entity-missing"))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            linkStoryEntity: vi.fn().mockRejectedValue(new EntityNotFoundError("entity-missing")),
        }).linkStoryEntity({ storyId: "story-a", entityId: "entity-missing" } as never))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            updateEntity: vi.fn().mockRejectedValue(new EntityRevisionConflictError("entity-a")),
        }).updateEntity("entity-a", { baseRevisionId: "rev-e-0", name: "Stale", type: "person" } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            createEntityRelation: vi.fn().mockRejectedValue(new EntityRelationConflictError("distinct")),
        }).createEntityRelation({ fromEntityId: "entity-a", toEntityId: "entity-a", relationType: "related_to" } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({ createEntity: vi.fn() }).createEntity({ name: "Jeff Dean", type: "superhero" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });
});
