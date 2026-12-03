import "reflect-metadata";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Get,
    Headers,
    HttpCode,
    Inject,
    NotFoundException,
    Optional,
    Param,
    Post,
    Query,
} from "@nestjs/common";
import { ZodError } from "zod";
import {
    storyAgentCandidateListSchema,
    storyAgentCandidateRecordSchema,
    storyAgentGenerationSchema,
    type StoryDetail,
} from "@cosmos/api-views";
import { catalogPage, mapDomainCommandError } from "../../../shared/http/index.js";
import { toPublicEntryDetail } from "../../content/index.js";
import { WorkflowHostError } from "../../workflow/index.js";
import { StoryAgentCandidateError, type StoryAgentCandidates } from "../application/story-agent-candidates.js";
import type { StoryAgentWorkflowControl } from "../application/story-agent-workflow-control.js";
import type { StoryHttpPort } from "../ports/story-http.port.js";
import {
    linkEntryStoryPipe,
    mergeStoriesPipe,
    migrateStoryUserStatePipe,
    moveEntryToStoryPipe,
    splitStoryPipe,
    storyAgentCandidateDecisionPipe,
    storyAgentCandidateListQueryPipe,
    storyAgentGenerationRequestPipe,
    storySubtypeQueryPipe,
    unlinkEntryStoryPipe,
    updateStoryRevisionPipe,
    type LinkEntryStoryCommand,
    type MergeStoriesCommand,
    type MigrateStoryUserStateCommand,
    type MoveEntryToStoryCommand,
    type SplitStoryCommand,
    type StoryAgentCandidateDecision,
    type StoryAgentCandidateListQuery,
    type StoryAgentGenerationRequest,
    type StorySubtypeQuery,
    type UnlinkEntryStoryCommand,
    type UpdateStoryRevisionCommand,
} from "../dto/story.dto.js";

export const STORY_HTTP_PORT = "COSMOS_STORY_HTTP_PORT";

/**
 * Story detail 有两处成员投影：单个主成员 `entry` 与成员列表 `entries`。
 * 历史壳可以没有主成员（ADR-0012 决定 2），因此 `entry` 必须允许为 null。
 */
export function toPublicStoryDetail(story: StoryDetail) {
    return {
        ...story,
        entry: story.entry === null ? null : toPublicEntryDetail(story.entry),
        entries: story.entries.map(toPublicEntryDetail),
    };
}

function storyGenerationError(error: unknown): never {
    if (error instanceof ZodError) {
        throw new BadRequestException({
            code: "validation_failed",
            message: "Invalid Story generation input.",
            retryable: false,
        });
    }
    if (!(error instanceof WorkflowHostError)) throw error;
    const response = { code: error.code, message: error.message, retryable: false };
    if (error.code === "not_found") throw new NotFoundException(response);
    if (error.code === "invalid_state") throw new BadRequestException(response);
    throw new ConflictException(response);
}

@Controller()
export class StoryController {
    constructor(
        @Inject(STORY_HTTP_PORT)
        private readonly storyPort: StoryHttpPort,
        @Optional()
        @Inject("COSMOS_STORY_AGENT_CANDIDATES")
        private readonly storyAgentCandidates?: StoryAgentCandidates,
        @Optional()
        @Inject("COSMOS_STORY_AGENT_WORKFLOW_CONTROL")
        private readonly storyAgentControl?: StoryAgentWorkflowControl,
    ) {}

    @Get("stories/:storyId")
    async story(@Param("storyId") storyId: string) {
        const result = await this.storyPort.story(storyId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Story not found: ${storyId}`,
                retryable: false,
            });
        }
        return toPublicStoryDetail(result);
    }

    @Post("stories/:storyId/entry-moves")
    async moveEntryToStory(
        @Param("storyId") storyId: string,
        @Body(moveEntryToStoryPipe) parsed: MoveEntryToStoryCommand,
    ) {
        try {
            const result = await this.storyPort.moveEntryToStory({
                entryId: parsed.entryId,
                storyId,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
            if (!result) {
                throw new NotFoundException({
                    code: "not_found",
                    message: `Entry not found: ${parsed.entryId}`,
                    retryable: false,
                });
            }
            return result;
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("stories/:storyId/revisions")
    async updateStoryRevision(
        @Param("storyId") storyId: string,
        @Body(updateStoryRevisionPipe) parsed: UpdateStoryRevisionCommand,
    ) {
        try {
            return await this.storyPort.updateStoryRevision({
                storyId,
                baseRevisionId: parsed.baseRevisionId,
                title: parsed.title,
                summary: parsed.summary ?? null,
                kind: parsed.kind,
                subtype: parsed.subtype ?? null,
                timeRange: parsed.timeRange ?? null,
                keyFacts: parsed.keyFacts ?? [],
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("stories/merges")
    async mergeStories(@Body(mergeStoriesPipe) parsed: MergeStoriesCommand) {
        try {
            return await this.storyPort.mergeStories({
                canonicalStoryId: parsed.canonicalStoryId,
                obsoleteStoryIds: parsed.obsoleteStoryIds,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("stories/:storyId/splits")
    async splitStory(
        @Param("storyId") storyId: string,
        @Body(splitStoryPipe) parsed: SplitStoryCommand,
    ) {
        try {
            return await this.storyPort.splitStory({
                storyId,
                successors: parsed.successors.map((successor) => ({
                    title: successor.title,
                    summary: successor.summary ?? null,
                    kind: successor.kind,
                    subtype: successor.subtype ?? null,
                    timeRange: successor.timeRange ?? null,
                    keyFacts: successor.keyFacts ?? [],
                    entryIds: successor.entryIds,
                    evidenceEntryIds: successor.evidenceEntryIds,
                    entityIds: successor.entityIds,
                    topicIds: successor.topicIds,
                })),
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("stories/:storyId/user-state-migrations")
    async migrateStoryUserState(
        @Param("storyId") storyId: string,
        @Body(migrateStoryUserStatePipe) parsed: MigrateStoryUserStateCommand,
    ) {
        try {
            return await this.storyPort.migrateStoryUserState({
                sourceStoryId: storyId,
                targetStoryId: parsed.targetStoryId,
                favorite: parsed.favorite,
                readState: parsed.readState,
                labelIds: parsed.labelIds,
                collectionIds: parsed.collectionIds,
                annotationIds: parsed.annotationIds,
                spotlightPlacementIds: parsed.spotlightPlacementIds,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
                basis: parsed.basis ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Get("story-subtypes")
    async listStorySubtypes(@Query(storySubtypeQueryPipe) parsed: StorySubtypeQuery) {
        const items = await this.storyPort.listStorySubtypes({ kind: parsed.kind });
        return catalogPage(items);
    }

    @Post("entry-story-links")
    async linkEntryStory(@Body(linkEntryStoryPipe) parsed: LinkEntryStoryCommand) {
        try {
            return await this.storyPort.linkEntryStory({
                entryId: parsed.entryId,
                storyId: parsed.storyId,
                relationType: parsed.relationType,
                producer: parsed.producer ?? null,
                producerVersion: parsed.producerVersion ?? null,
                confidence: parsed.confidence ?? null,
                evidence: parsed.evidence ?? null,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("entry-story-links/removals")
    async unlinkEntryStory(@Body(unlinkEntryStoryPipe) parsed: UnlinkEntryStoryCommand) {
        try {
            return await this.storyPort.unlinkEntryStory({
                entryId: parsed.entryId,
                storyId: parsed.storyId,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("stories/:storyId/agent-candidates")
    @HttpCode(202)
    async proposeStoryAgentCandidate(
        @Param("storyId") storyId: string,
        @Body(storyAgentGenerationRequestPipe) parsed: StoryAgentGenerationRequest,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        if (!idempotencyKey?.trim() || idempotencyKey.length > 200) {
            throw new BadRequestException({
                code: "validation_failed",
                message: "A valid generation request and Idempotency-Key are required.",
                retryable: false,
            });
        }
        if (!this.storyAgentControl) {
            throw new ConflictException({
                code: "conflict",
                message: "Story Agent generation is not configured.",
                retryable: false,
            });
        }
        try {
            return storyAgentGenerationSchema.parse(
                await this.storyAgentControl.enqueue({ storyId, ...parsed, idempotencyKey }),
            );
        } catch (error) {
            storyGenerationError(error);
        }
    }

    @Get("stories/:storyId/agent-generations/:runId")
    async storyAgentGeneration(@Param("storyId") storyId: string, @Param("runId") runId: string) {
        if (!this.storyAgentControl) {
            throw new ConflictException({
                code: "conflict",
                message: "Story Agent generation is not configured.",
                retryable: false,
            });
        }
        try {
            return storyAgentGenerationSchema.parse(await this.storyAgentControl.read(storyId, runId));
        } catch (error) {
            storyGenerationError(error);
        }
    }

    @Post("stories/:storyId/agent-generations/:runId/cancellations")
    @HttpCode(200)
    async cancelStoryAgentGeneration(@Param("storyId") storyId: string, @Param("runId") runId: string) {
        if (!this.storyAgentControl) {
            throw new ConflictException({
                code: "conflict",
                message: "Story Agent generation is not configured.",
                retryable: false,
            });
        }
        try {
            return storyAgentGenerationSchema.parse(await this.storyAgentControl.cancel(storyId, runId));
        } catch (error) {
            storyGenerationError(error);
        }
    }

    @Get("story-agent-candidates")
    async listGlobalStoryAgentCandidates(@Query(storyAgentCandidateListQueryPipe) query: StoryAgentCandidateListQuery) {
        if (!this.storyAgentCandidates) {
            throw new ConflictException({
                code: "conflict",
                message: "Story candidates are not enabled.",
                retryable: false,
            });
        }
        const items = await this.storyAgentCandidates.listGlobal(query, { allowedProfiles: ["summary-only"] });
        return storyAgentCandidateListSchema.parse({ items });
    }

    @Get("stories/:storyId/agent-candidates")
    async listStoryAgentCandidates(@Param("storyId") storyId: string) {
        if (!this.storyAgentCandidates) {
            throw new ConflictException({
                code: "conflict",
                message: "Story candidates are not enabled.",
                retryable: false,
            });
        }
        return storyAgentCandidateRecordSchema.array().parse(
            await this.storyAgentCandidates.list(storyId, { allowedProfiles: ["summary-only"] }),
        );
    }

    @Post("story-agent-candidates/:candidateId/decision")
    async decideStoryAgentCandidate(
        @Param("candidateId") candidateId: string,
        @Body(storyAgentCandidateDecisionPipe) parsed: StoryAgentCandidateDecision,
    ) {
        if (!this.storyAgentCandidates) {
            throw new ConflictException({
                code: "conflict",
                message: "Story candidates are not enabled.",
                retryable: false,
            });
        }
        try {
            return storyAgentCandidateRecordSchema.parse(
                await this.storyAgentCandidates.decide(candidateId, parsed.decision, {
                    actorId: "user",
                    canManageCandidates: true,
                }),
            );
        } catch (error) {
            if (!(error instanceof StoryAgentCandidateError)) throw error;
            const response = { code: error.code, message: error.message, retryable: false };
            if (error.code === "not_found") throw new NotFoundException(response);
            throw new ConflictException(response);
        }
    }
}
