import "reflect-metadata";
import { randomUUID } from "node:crypto";
import {
    BadRequestException,
    Body,
    ConflictException,
    Controller,
    Get,
    Headers,
    Inject,
    NotFoundException,
    Optional,
    Param,
    Post,
    Query,
    StreamableFile,
} from "@nestjs/common";
import {
    contentRebuildResultSchema,
    contentSelectionResultSchema,
    mediaCleanupRunSnapshotSchema,
    structuredContentViewSchema,
} from "@cosmos/api-views";
import {
    mapDomainCommandError,
    requireIdempotencyKey,
} from "../../../shared/http/index.js";
import {
    productRunSchema,
    toProductWorkflowRunStatus,
    WorkflowHostConflictError,
    type WorkflowEnvelope,
    type WorkflowHostStore,
} from "../../workflow/index.js";
import { ContentCommandError, type ContentCommands } from "../application/content-commands.js";
import type { ContentQuery } from "../application/content-query.js";
import type { ContentRebuild } from "../application/content-rebuild.js";
import type { MediaCleanupWorkflowControlService } from "../application/media-cleanup.js";
import {
    toPublicEntryDetail,
    toPublicPage,
    toPublicRevisionDetail,
} from "../application/public-projection.js";
import type { ContentHttpPort } from "../ports/content-http.port.js";
import {
    contentRebuildPipe,
    contentSelectionPipe,
    entryListQueryPipe,
    feedQueryPipe,
    linkEntryRelationPipe,
    mediaCleanupPipe,
    searchQueryPipe,
    unlinkEntryRelationPipe,
    type ContentRebuildCommand,
    type ContentSelectionCommand,
    type EntryListQuery,
    type FeedQuery,
    type LinkEntryRelationCommand,
    type MediaCleanupCommand,
    type SearchQuery,
    type UnlinkEntryRelationCommand,
} from "../dto/content.dto.js";

export const CONTENT_HTTP_PORT = "COSMOS_CONTENT_HTTP_PORT";

@Controller()
export class ContentController {
    constructor(
        @Inject(CONTENT_HTTP_PORT)
        private readonly content: ContentHttpPort,
        @Optional()
        @Inject("COSMOS_CONTENT_QUERY")
        private readonly contentQuery?: ContentQuery,
        @Optional()
        @Inject("COSMOS_CONTENT_COMMANDS")
        private readonly contentCommands?: ContentCommands,
        @Optional()
        @Inject("COSMOS_CONTENT_REBUILD")
        private readonly contentRebuild?: ContentRebuild,
        @Optional()
        @Inject("COSMOS_MEDIA_CLEANUP_CONTROL")
        private readonly mediaCleanupControl?: MediaCleanupWorkflowControlService,
        @Optional()
        @Inject("COSMOS_WORKFLOW_STORE")
        private readonly workflowStore?: WorkflowHostStore,
    ) {}

    private async toMediaCleanupSnapshot(envelope: WorkflowEnvelope) {
        const report = await this.content.getMediaCleanupReport(envelope.runId);
        const parsedProductRun = productRunSchema.safeParse(envelope.productRun);
        return mediaCleanupRunSnapshotSchema.parse({
            runId: envelope.runId,
            status: toProductWorkflowRunStatus(envelope.status),
            report,
            error: parsedProductRun.success ? parsedProductRun.data.error ?? null : null,
        });
    }

    @Get("revisions/:revisionId/content")
    async revisionContent(
        @Param("revisionId") revisionId: string,
        @Query() query: Record<string, unknown> = {},
    ) {
        const version = query.representationVersion;
        if (
            Object.keys(query).some((key) => key !== "representationVersion")
            || (version !== undefined && (typeof version !== "string" || !/^[1-9]\d*$/.test(version) || !Number.isSafeInteger(Number(version))))
        ) {
            throw new BadRequestException({
                code: "validation_failed",
                message: "Expected a positive representationVersion only.",
                retryable: false,
            });
        }
        if (!this.contentQuery) {
            throw new ConflictException({ code: "conflict", message: "Content reading is not enabled.", retryable: false });
        }
        const result = await this.contentQuery.structuredContent(
            {
                entryRevisionId: revisionId,
                ...(version === undefined ? {} : { representationVersion: Number(version) }),
            },
            { allowedProfiles: ["structured-content"] },
        );
        if (!result) {
            throw new NotFoundException({ code: "not_found", message: `Revision not found: ${revisionId}`, retryable: false });
        }
        return structuredContentViewSchema.parse(result);
    }

    @Post("revisions/:revisionId/content/rebuild")
    async rebuildRevisionContent(
        @Param("revisionId") revisionId: string,
        @Body(contentRebuildPipe) _body: ContentRebuildCommand,
    ) {
        if (!this.contentRebuild) {
            throw new ConflictException({ code: "conflict", message: "Content rebuild is not enabled.", retryable: false });
        }
        try {
            return contentRebuildResultSchema.parse(
                await this.contentRebuild.rebuild(revisionId, { actorId: "user", canManageRepresentations: true }),
            );
        } catch (error) {
            if (!(error instanceof ContentCommandError)) throw error;
            const response = { code: error.code, message: error.message, retryable: false };
            if (error.code === "not_found") throw new NotFoundException(response);
            if (error.code === "invalid_command") throw new BadRequestException(response);
            throw new ConflictException(response);
        }
    }

    @Post("revisions/:revisionId/content/selection")
    async selectRevisionContent(
        @Param("revisionId") revisionId: string,
        @Body(contentSelectionPipe) parsed: ContentSelectionCommand,
    ) {
        if (!this.contentCommands) {
            throw new ConflictException({ code: "conflict", message: "Content management is not enabled.", retryable: false });
        }
        try {
            return contentSelectionResultSchema.parse(
                await this.contentCommands.select(
                    { ...parsed, entryRevisionId: revisionId },
                    { actorId: "user", canManageRepresentations: true },
                ),
            );
        } catch (error) {
            if (!(error instanceof ContentCommandError)) throw error;
            const response = { code: error.code, message: error.message, retryable: false };
            if (error.code === "not_found") throw new NotFoundException(response);
            if (error.code === "invalid_command") throw new BadRequestException(response);
            throw new ConflictException(response);
        }
    }

    @Get("feed")
    async feed(@Query(feedQueryPipe) parsed: FeedQuery) {
        return toPublicPage(await this.content.feed({
            cursor: parsed.cursor,
            limit: parsed.limit,
            readStatus: parsed.readStatus,
        }));
    }

    @Get("search")
    async search(@Query(searchQueryPipe) parsed: SearchQuery) {
        return toPublicPage(await this.content.search(parsed));
    }

    @Get("entries")
    async entries(@Query(entryListQueryPipe) parsed: EntryListQuery) {
        return toPublicPage(await this.content.entries({
            sourceId: parsed.sourceId,
            cursor: parsed.cursor,
            limit: parsed.limit,
        }));
    }

    @Get("entries/:entryId")
    async entry(@Param("entryId") entryId: string) {
        const result = await this.content.entry(entryId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Entry not found: ${entryId}`,
                retryable: false,
            });
        }
        return toPublicEntryDetail(result);
    }

    @Get("revisions/:revisionId")
    async revision(@Param("revisionId") revisionId: string) {
        const result = await this.content.revision(revisionId);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Revision not found: ${revisionId}`,
                retryable: false,
            });
        }
        return toPublicRevisionDetail(result);
    }

    @Get("assets/:assetId")
    async asset(@Param("assetId") assetId: string) {
        const asset = await this.content.readAsset(assetId);
        if (!asset) {
            throw new NotFoundException({
                code: "not_found",
                message: `Asset not found: ${assetId}`,
                retryable: false,
            });
        }
        return new StreamableFile(Buffer.from(asset.content), {
            type: asset.mimeType,
        });
    }

    @Post("entry-relations")
    async linkEntryRelation(@Body(linkEntryRelationPipe) parsed: LinkEntryRelationCommand) {
        try {
            return await this.content.linkEntryRelation({
                fromEntryId: parsed.fromEntryId,
                toEntryId: parsed.toEntryId,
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

    @Post("entry-relations/removals")
    async unlinkEntryRelation(@Body(unlinkEntryRelationPipe) parsed: UnlinkEntryRelationCommand) {
        try {
            return await this.content.unlinkEntryRelation({
                fromEntryId: parsed.fromEntryId,
                toEntryId: parsed.toEntryId,
                actor: parsed.actor ?? null,
                reason: parsed.reason ?? null,
            });
        } catch (error) {
            mapDomainCommandError(error);
        }
    }

    @Post("media-cleanups")
    async createMediaCleanup(
        @Body(mediaCleanupPipe) command: MediaCleanupCommand = {},
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        if (!this.mediaCleanupControl) {
            throw new ConflictException({
                code: "conflict",
                message: "The durable workflow host is not enabled.",
                retryable: false,
            });
        }
        try {
            const providedKey = idempotencyKey === undefined ? undefined : requireIdempotencyKey(idempotencyKey);
            const key = providedKey ?? `media-cleanup:${randomUUID()}`;
            const envelope = await this.mediaCleanupControl.enqueue({
                sourceId: command.sourceId ?? null,
                dryRun: command.dryRun ?? true,
                idempotencyKey: key,
            });
            return this.toMediaCleanupSnapshot(envelope);
        } catch (error) {
            if (error instanceof WorkflowHostConflictError) {
                throw new ConflictException({
                    code: "conflict",
                    message: error.message,
                    retryable: false,
                });
            }
            throw error;
        }
    }

    @Get("media-cleanups/:runId")
    async mediaCleanup(@Param("runId") runId: string) {
        const envelope = await this.workflowStore?.loadWorkflowEnvelope(runId);
        if (!envelope) {
            throw new NotFoundException({
                code: "not_found",
                message: `Media cleanup run not found: ${runId}`,
                retryable: false,
            });
        }
        return this.toMediaCleanupSnapshot(envelope);
    }
}
