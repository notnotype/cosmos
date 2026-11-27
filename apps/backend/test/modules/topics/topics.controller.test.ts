import { describe, expect, it, vi } from "vitest";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import {
    TopicMembershipNotFoundError,
    TopicMergeConflictError,
    TopicRevisionConflictError,
} from "@cosmos/backend";
import { TopicsController } from "../../../src/modules/topics/index.js";
import { withPipes } from "../../fixtures/controller-pipe-invoker.js";

function topicDetailFixture() {
    return {
        topic: { id: "topic-a", revisionId: "rev-t-1", title: "Topic A", purpose: "p", scope: null },
        members: [{ storyId: "story-a", role: "core", reason: "seed", actor: "user", revision: 1, removed: false }],
    };
}

function makeController(port: Record<string, unknown>) {
    return withPipes(new TopicsController(port as never));
}

describe("TopicsController orchestration", () => {
    it("creates a topic and returns the detail", async () => {
        const port = { createTopic: vi.fn().mockResolvedValue(topicDetailFixture()) };
        const result = await makeController(port).createTopic({
            title: "Topic A", purpose: "p", scope: null, seedStoryId: "story-a", actor: "user",
        } as never);
        expect(result).toMatchObject({ topic: { id: "topic-a" } });
        expect(port.createTopic).toHaveBeenCalledWith({
            title: "Topic A", purpose: "p", scope: null, seedStoryId: "story-a", actor: "user", reason: null,
        });
    });

    it("maps missing topic to 404, conflicts to 409 and malformed member commands to 400", async () => {
        await expect(makeController({ topic: vi.fn().mockResolvedValue(null) }).topic("topic-missing"))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({
            updateTopic: vi.fn().mockRejectedValue(new TopicRevisionConflictError("topic-a")),
        }).updateTopic("topic-a", { baseRevisionId: "rev-t-1", title: "Stale", purpose: "p", scope: null } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            mergeTopics: vi.fn().mockRejectedValue(new TopicMergeConflictError("Topic is already merged: topic-b")),
        }).mergeTopics({ canonicalTopicId: "topic-a", obsoleteTopicIds: ["topic-b"] } as never))
            .rejects.toBeInstanceOf(ConflictException);

        await expect(makeController({
            removeTopicMember: vi.fn().mockRejectedValue(new TopicMembershipNotFoundError("Topic member not found")),
        }).removeTopicMember("topic-a", { storyId: "story-missing" } as never))
            .rejects.toBeInstanceOf(NotFoundException);

        await expect(makeController({ addTopicMember: vi.fn() })
            .addTopicMember("topic-a", { storyId: "story-a", role: "not-a-role" } as never))
            .rejects.toBeInstanceOf(BadRequestException);
    });
});
