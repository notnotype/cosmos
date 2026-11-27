import type { JobSnapshot, RunSnapshot } from "@cosmos/api-views";
import type { WorkflowAttemptSnapshot } from "../../../shared/primitives/index.js";

export interface WorkflowRunsHttpPort {
    getRun(runId: string): Promise<RunSnapshot | null>;
    listRunJobs(runId: string): Promise<readonly JobSnapshot[]>;
    getJob(jobId: string): Promise<JobSnapshot | null>;
    listWorkflowAttempts(jobId: string): Promise<readonly WorkflowAttemptSnapshot[]>;
    getWorkflowAttempt(attemptId: string): Promise<WorkflowAttemptSnapshot | null>;
    events(input: { afterSequence: number; limit: number }): Promise<readonly {
        id: string;
        type: string;
        version: string;
        occurredAt: string;
        payload: unknown;
    }[]>;
    latestEventSequence(): Promise<number>;
}
