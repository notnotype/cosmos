import { describe, expect, it } from "vitest";

import {
    ConnectorProbeService,
} from "../../src/modules/sources/application/connector-probe.js";
import {
    ProbeWorker,
} from "../../src/worker/probe-worker.js";
import type {
    CosmosRepository,
} from "@cosmos/backend";
import type {
    IngestConnector,
} from "@cosmos/plugin-sdk";

import { captureLogger } from "../fixtures/application-test-support.js";
import { runIngestWorkflowOnce } from "../fixtures/durable-ingest.fixtures.js";
import { createFixtureSource, withRepository } from "../fixtures/storage-index.fixtures.js";

describe("runtime logging context", () => {
    it("propagates WorkflowRun, Job, Source and Connector ids into connector work", async () => {
        await withRepository("logger-context", async (repository) => {
            const source = await createFixtureSource(repository, {
                name: "Logger fixture",
                config: {},
            });
            const { logger, records } = captureLogger();
            const connector: IngestConnector = {
                id: "bilibili",
                description: "Bilibili",
                configVersion: "v1",
                capabilities: [],
                validate: () => undefined,
                async fetchItems() {
                    logger.info("connector.inside");
                    return { items: [], nextCursor: null };
                },
            };

            const summary = await runIngestWorkflowOnce(repository, {
                sourceId: source.id,
                connector,
                logger,
            });

            const record = records
                .find((item) => item.event === "connector.inside");
            expect(record).toMatchObject({
                runId: summary.runId,
                sourceId: source.id,
                connectorId: "bilibili",
            });
            expect(typeof record?.jobId).toBe("string");
        });
    });

    it("records rejected and failed Job completion without claiming success", async () => {
        const rejectedCapture = captureLogger();
        const rejectedRepository = {
            listSources: async () => [],
            listScheduleTriggers: async () => [],
            claimNextJob: async ({ acceptedKinds }: { acceptedKinds: readonly string[] }) => {
                expect(acceptedKinds).toEqual(["source-probe", "source-config-probe"]);
                return {
                    id: "job-1",
                    kind: "source-probe",
                    leaseToken: "lease-1",
                    attempts: 1,
                    maxAttempts: 3,
                    payload: { sourceId: "source-1" },
                };
            },
            completeJob: async () => false,
        } as unknown as CosmosRepository;
        const rejectedWorker = new ProbeWorker(
            rejectedRepository,
            {
                owner: "worker-1",
                leaseMs: 60_000,
                probe: {
                    runSource: async () => ({
                        sourceId: "source-1",
                        connectorId: "bilibili",
                        itemCount: 0,
                        nextCursorAvailable: false,
                        checkedAt: "2026-08-08T00:00:00.000Z",
                    }),
                } as unknown as ConnectorProbeService,
                logger: rejectedCapture.logger,
            },
        );

        await expect(rejectedWorker.pollOnce()).resolves.toBeNull();
        expect(rejectedCapture.records.some((record) => (
            record.event === "job.completion_rejected"
        ))).toBe(true);

        const failedCapture = captureLogger();
        const failedRepository = {
            listSources: async () => [],
            listScheduleTriggers: async () => [],
            claimNextJob: async ({ acceptedKinds }: { acceptedKinds: readonly string[] }) => {
                expect(acceptedKinds).toEqual(["source-probe", "source-config-probe"]);
                return {
                    id: "job-2",
                    kind: "source-probe",
                    leaseToken: "lease-2",
                    attempts: 1,
                    maxAttempts: 3,
                    payload: { sourceId: "source-1" },
                };
            },
            completeJob: async () => {
                throw new Error("database unavailable");
            },
        } as unknown as CosmosRepository;
        const failedWorker = new ProbeWorker(
            failedRepository,
            {
                owner: "worker-1",
                leaseMs: 60_000,
                probe: {
                    runSource: async () => ({
                        sourceId: "source-1",
                        connectorId: "bilibili",
                        itemCount: 0,
                        nextCursorAvailable: false,
                        checkedAt: "2026-08-08T00:00:00.000Z",
                    }),
                } as unknown as ConnectorProbeService,
                logger: failedCapture.logger,
            },
        );

        await expect(failedWorker.pollOnce()).resolves.toBeNull();
        expect(failedCapture.records.some((record) => (
            record.event === "job.completion_failed"
        ))).toBe(true);
    });
});
