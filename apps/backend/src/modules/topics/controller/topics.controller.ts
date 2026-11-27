import "reflect-metadata";
import { Body, Controller, Get, Inject, NotFoundException, Param, Post, Query } from "@nestjs/common";
import { clampLimit, mapDomainCommandError } from "../../../shared/http/index.js";
import type { TopicsHttpPort } from "../ports/topics-http.port.js";
import {
    addTopicMemberPipe,
    createTopicPipe,
    mergeTopicsPipe,
    removeTopicMemberPipe,
    restoreTopicMemberPipe,
    updateTopicMemberRolePipe,
    updateTopicPipe,
    type AddTopicMemberCommand,
    type CreateTopicCommand,
    type MergeTopicsCommand,
    type RemoveTopicMemberCommand,
    type RestoreTopicMemberCommand,
    type UpdateTopicCommand,
    type UpdateTopicMemberRoleCommand,
} from "../dto/topics.dto.js";

export const TOPICS_HTTP_PORT = "COSMOS_TOPICS_HTTP_PORT";

@Controller()
export class TopicsController {
    constructor(
        @Inject(TOPICS_HTTP_PORT)
        private readonly topics: TopicsHttpPort,
    ) {}

    @Get("topics")
    async listTopics(@Query("cursor") cursor?: string, @Query("limit") limit?: string) {
        return this.topics.listTopics({
            cursor,
            limit: clampLimit(limit),
        });
    }

    @Get("topics/:topicId")
    async topic(@Param("topicId") topicId: string) {
        const result = await this.topics.topic(topicId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Topic not found: ${topicId}`,
                retryable: false,
            });
        }
        return result;
    }

    @Post("topics")
    async createTopic(@Body(createTopicPipe) parsed: CreateTopicCommand) {
        try {
            return await this.topics.createTopic({
                title: parsed.title,
                purpose: parsed.purpose,
                scope: parsed.scope ?? null,
                seedStoryId: parsed.seedStoryId ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/:topicId/revisions")
    async updateTopic(
        @Param("topicId") topicId: string,
        @Body(updateTopicPipe) parsed: UpdateTopicCommand,
    ) {
        try {
            return await this.topics.updateTopic({
                topicId,
                baseRevisionId: parsed.baseRevisionId,
                title: parsed.title,
                purpose: parsed.purpose,
                scope: parsed.scope ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/merges")
    async mergeTopics(@Body(mergeTopicsPipe) parsed: MergeTopicsCommand) {
        try {
            return await this.topics.mergeTopics({
                canonicalTopicId: parsed.canonicalTopicId,
                obsoleteTopicIds: parsed.obsoleteTopicIds,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/:topicId/members")
    async addTopicMember(
        @Param("topicId") topicId: string,
        @Body(addTopicMemberPipe) parsed: AddTopicMemberCommand,
    ) {
        try {
            return await this.topics.addTopicMember({
                topicId,
                storyId: parsed.storyId,
                role: parsed.role,
                reason: parsed.reason ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/:topicId/member-role-updates")
    async updateTopicMemberRole(
        @Param("topicId") topicId: string,
        @Body(updateTopicMemberRolePipe) parsed: UpdateTopicMemberRoleCommand,
    ) {
        try {
            return await this.topics.updateTopicMemberRole({
                topicId,
                storyId: parsed.storyId,
                role: parsed.role,
                reason: parsed.reason ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/:topicId/member-removals")
    async removeTopicMember(
        @Param("topicId") topicId: string,
        @Body(removeTopicMemberPipe) parsed: RemoveTopicMemberCommand,
    ) {
        try {
            return await this.topics.removeTopicMember({
                topicId,
                storyId: parsed.storyId,
                reason: parsed.reason ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("topics/:topicId/member-restorations")
    async restoreTopicMember(
        @Param("topicId") topicId: string,
        @Body(restoreTopicMemberPipe) parsed: RestoreTopicMemberCommand,
    ) {
        try {
            return await this.topics.restoreTopicMember({
                topicId,
                storyId: parsed.storyId,
                role: parsed.role,
                reason: parsed.reason ?? null,
                actor: parsed.actor ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }
}
