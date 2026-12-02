import "reflect-metadata";
import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Headers,
    HttpCode,
    HttpException,
    Inject,
    Param,
    Patch,
    Post,
    Put,
    Query,
} from "@nestjs/common";
import type {
    CreateWorkspaceCommand,
    ListWorkspacesQuery,
    ReplaceWorkspaceBindingsCommand,
    UpdateWorkspaceCommand,
    UpdateWorkspaceInteractionStateCommand,
    WorkspaceGenerationRequest,
} from "@cosmos/api-views";
import {
    mapDomainCommandError,
    parsePositiveInteger,
    requireIdempotencyKey,
} from "../../../shared/http/index.js";
import {
    createWorkspacePipe,
    enqueueWorkspaceGenerationPipe,
    listWorkspacesQueryPipe,
    replaceWorkspaceBindingsPipe,
    updateWorkspaceInteractionStatePipe,
    updateWorkspacePipe,
} from "../dto/workspaces.dto.js";
import { WORKSPACES_HTTP_PORT, type WorkspacesHttpPort } from "../ports/workspaces-store.port.js";

function mapWorkspaceError(error: unknown): never {
    if (error instanceof HttpException) {
        throw error;
    }
    if (error instanceof Error && "code" in error) {
        if (error.code === "invalid_configuration" || error.code === "malformed_payload") {
            throw new BadRequestException({
                code: error.code,
                message: error.message,
                retryable: false,
            });
        }
        if (error.code === "dependency_unavailable") {
            const retryable = "retryable" in error && error.retryable === true;
            throw new HttpException(
                { code: "dependency_unavailable", message: error.message, retryable },
                retryable ? 503 : 500,
            );
        }
    }
    mapDomainCommandError(error);
}

@Controller("workspaces")
export class WorkspacesController {
    constructor(
        @Inject(WORKSPACES_HTTP_PORT)
        private readonly workspaces: WorkspacesHttpPort,
    ) {}

    @Get()
    async listWorkspaces(@Query(listWorkspacesQueryPipe) query: ListWorkspacesQuery) {
        try {
            return await this.workspaces.listWorkspaces(query);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Post()
    @HttpCode(201)
    async createWorkspace(@Body(createWorkspacePipe) body: CreateWorkspaceCommand) {
        try {
            return await this.workspaces.createWorkspace(body);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Get(":workspaceId")
    async getWorkspace(@Param("workspaceId") workspaceId: string) {
        try {
            return await this.workspaces.getWorkspace(workspaceId);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Patch(":workspaceId")
    async updateWorkspace(
        @Param("workspaceId") workspaceId: string,
        @Body(updateWorkspacePipe) body: UpdateWorkspaceCommand,
    ) {
        try {
            return await this.workspaces.updateWorkspace(workspaceId, body);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Post(":workspaceId/removals")
    @HttpCode(200)
    async deleteWorkspace(@Param("workspaceId") workspaceId: string) {
        try {
            return await this.workspaces.deleteWorkspace(workspaceId);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Put(":workspaceId/bindings")
    async replaceWorkspaceBindings(
        @Param("workspaceId") workspaceId: string,
        @Body(replaceWorkspaceBindingsPipe) body: ReplaceWorkspaceBindingsCommand,
    ) {
        try {
            return await this.workspaces.replaceWorkspaceBindings(workspaceId, body);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Put(":workspaceId/interaction-state")
    async updateInteractionState(
        @Param("workspaceId") workspaceId: string,
        @Body(updateWorkspaceInteractionStatePipe) body: UpdateWorkspaceInteractionStateCommand,
    ) {
        try {
            return await this.workspaces.updateInteractionState(workspaceId, body);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Post(":workspaceId/generations")
    @HttpCode(202)
    async enqueueGeneration(
        @Param("workspaceId") workspaceId: string,
        @Body(enqueueWorkspaceGenerationPipe) body: WorkspaceGenerationRequest,
        @Headers("idempotency-key") idempotencyKey?: string,
    ) {
        try {
            const key = requireIdempotencyKey(idempotencyKey);
            return await this.workspaces.enqueueGeneration(workspaceId, body, key);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Get(":workspaceId/generations/:runId")
    async getGeneration(
        @Param("workspaceId") workspaceId: string,
        @Param("runId") runId: string,
    ) {
        try {
            return await this.workspaces.getGeneration(workspaceId, runId);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Post(":workspaceId/generations/:runId/cancellations")
    @HttpCode(200)
    async cancelGeneration(
        @Param("workspaceId") workspaceId: string,
        @Param("runId") runId: string,
    ) {
        try {
            return await this.workspaces.cancelGeneration(workspaceId, runId);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }

    @Get(":workspaceId/revisions/:revision")
    async getRevision(
        @Param("workspaceId") workspaceId: string,
        @Param("revision") rawRevision: string,
    ) {
        try {
            const revision = parsePositiveInteger(rawRevision, "Revision must be a positive integer.");
            return await this.workspaces.getRevision(workspaceId, revision);
        } catch (error) {
            mapWorkspaceError(error);
        }
    }
}
