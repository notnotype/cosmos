import type { PrismaClient } from "@prisma/client";
import { STORY_DEEP_READ_WORKFLOW_ERROR_MESSAGES } from "../application/story-deep-read-workflow.js";

const publicFailureCodes = new Set([
    "timeout", "authentication_required", "rate_limited", "budget_exhausted",
    "invalid_configuration", "dependency_unavailable", "malformed_payload",
]);

export class PrismaStoryAgentFailureCodeReader {
    constructor(private readonly prisma: PrismaClient) {}

    async getStoryAgentFailureCode(runId: string, definitionKey = "cosmos.story-agent"): Promise<string | null> {
        const job = await this.prisma.job.findFirst({
            where: { workflowRunId: runId, kind: "workflow-activity", status: "failed_terminal",
                workflowRun: { definitionKey } },
            select: { errorCode: true },
            orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
        });
        if (job) {
            return job.errorCode && publicFailureCodes.has(job.errorCode) ? job.errorCode : null;
        }
        if (definitionKey === "cosmos.story-deep-read") {
            const run = await this.prisma.workflowRun.findFirst({
                where: { id: runId, definitionKey, status: "failed" },
                select: { errorMessage: true },
            });
            if (run?.errorMessage === STORY_DEEP_READ_WORKFLOW_ERROR_MESSAGES.budget_exhausted) {
                return "budget_exhausted";
            }
            if (run?.errorMessage === STORY_DEEP_READ_WORKFLOW_ERROR_MESSAGES.malformed_payload) {
                return "malformed_payload";
            }
        }
        return null;
    }
}
