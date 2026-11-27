import type { MediaCleanupReport } from "@cosmos/api-views";
import type { HostActionExecutionFence } from "../../workflow/index.js";

export interface MediaCleanupRepositoryPort {
    runMediaCleanup(input: {
        workflowRunId: string;
        fence: HostActionExecutionFence;
        sourceId: string | null;
        dryRun: boolean;
    }): Promise<MediaCleanupReport>;
    getMediaCleanupReport(runId: string): Promise<MediaCleanupReport | null>;
}

export type CosmosRepository = MediaCleanupRepositoryPort;
