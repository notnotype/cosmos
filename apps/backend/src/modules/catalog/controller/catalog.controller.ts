import "reflect-metadata";
import { Controller, Get, Inject, NotFoundException, Param } from "@nestjs/common";
import type { CatalogPort } from "../application/catalog.js";
import { catalogPage, parsePositiveInteger } from "../../../shared/http/index.js";

export const CATALOG_PORT = "COSMOS_CATALOG";

@Controller()
export class CatalogController {
    constructor(
        @Inject(CATALOG_PORT)
        private readonly catalog: CatalogPort,
    ) {}

    @Get("connectors")
    connectors() {
        return this.catalog.listConnectors();
    }

    @Get("source-definitions")
    sourceDefinitions() {
        return catalogPage(this.catalog.listSourceDefinitions());
    }

    @Get("source-definitions/:id")
    sourceDefinition(@Param("id") id: string) {
        const result = this.catalog.getSourceDefinition(id);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Source definition not found: ${id}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("workflow-definitions")
    workflowDefinitions() {
        return catalogPage(this.catalog.listWorkflowDefinitions());
    }

    @Get("workflow-definitions/:id/versions/:version")
    workflowDefinition(@Param("id") id: string, @Param("version") version: string) {
        const parsedVersion = parsePositiveInteger(version);
        const result = this.catalog.getWorkflowDefinition(id, parsedVersion);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Workflow definition not found: ${id}@${version}`,
                retryable: false,
            });
        }
        return result;
    }

    @Get("action-definitions")
    actionDefinitions() {
        return catalogPage(this.catalog.listActionDefinitions());
    }

    @Get("action-definitions/:id/versions/:version")
    actionDefinition(@Param("id") id: string, @Param("version") version: string) {
        const parsedVersion = parsePositiveInteger(version);
        const result = this.catalog.getActionDefinition(id, parsedVersion);
        if (!result) {
            throw new NotFoundException({
                code: "not_found",
                message: `Action definition not found: ${id}@${version}`,
                retryable: false,
            });
        }
        return result;
    }
}
