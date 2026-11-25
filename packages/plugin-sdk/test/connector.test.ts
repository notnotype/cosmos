import { describe, expect, it } from "vitest";

import {
    ConnectorExecutionError,
    ConnectorRegistry,
    createTemporalValue,
    mediaDownloadCapability,
    normalizePublisher,
    type IngestConnector,
    type SourceExecutionSnapshot,
} from "../src/index.js";

function source(
    input: Partial<SourceExecutionSnapshot> = {},
): SourceExecutionSnapshot {
    return {
        id: "source-1",
        name: "Bilibili",
        sourceDefinitionRef: "source.bilibili@1",
        operationId: "fetch",
        connectorId: "bilibili",
        kind: "bilibili",
        config: { mode: "hot", limit: 5 },
        enabled: true,
        planId: "plan:source-1",
        mediaPolicy: null,
        revisionId: "source-1:1",
        connection: null,
        createdAt: "2026-08-08T00:00:00.000Z",
        updatedAt: "2026-08-08T00:00:00.000Z",
        ...input,
    };
}

function connector(id = "bilibili"): IngestConnector {
    return {
        id,
        description: "Bilibili",
        configVersion: "v1",
        capabilities: [mediaDownloadCapability],
        validate: () => undefined,
        async fetchItems() {
            return { items: [], nextCursor: null };
        },
    };
}

describe("ConnectorRegistry", () => {
    it("resolves by the manifest-projected connector id and projects descriptors", () => {
        const target = connector();
        const registry = new ConnectorRegistry([target]);

        expect(registry.resolve(source())).toBe(target);
        expect(registry.validate(source())).toBe(target);
        expect(registry.descriptors()).toEqual([{
            id: "bilibili",
            description: "Bilibili",
            capabilities: [mediaDownloadCapability],
            configVersion: "v1",
        }]);
    });

    it("resolves by connector id for connection-level probes", () => {
        const target = connector();
        const registry = new ConnectorRegistry([target]);

        expect(registry.resolveByConnectorId("bilibili")).toBe(target);
        expect(() => registry.resolveByConnectorId("missing"))
            .toThrow("Unsupported connector: missing");
    });

    it("rejects duplicate ids and unknown source connectors", () => {
        const target = connector();
        expect(() => new ConnectorRegistry([target, target]))
            .toThrow("Duplicate connector id: bilibili");

        const registry = new ConnectorRegistry([target]);
        expect(() => registry.resolve(source({ connectorId: "unknown" })))
            .toThrow("Unsupported source connector: unknown");
    });

    it("keeps the execution error name, code and retryability", () => {
        const error = new ConnectorExecutionError("rate_limited", "slow down", false);

        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe("ConnectorExecutionError");
        expect(error.code).toBe("rate_limited");
        expect(error.retryable).toBe(false);
        expect(new ConnectorExecutionError("timeout", "late").retryable).toBe(true);
    });
});

describe("SPI value helpers", () => {
    it("parses exact timestamps before fallback display text", () => {
        expect(createTemporalValue({
            exact: 1_786_170_123,
            raw: "3小时前",
            now: new Date("2026-08-10T12:00:00.000Z"),
        })).toEqual({
            exact: "2026-08-08T06:22:03.000Z",
            exactPrecision: "second",
            fallback: null,
        });

        expect(createTemporalValue({
            raw: "3小时前",
            now: new Date("2026-08-10T12:00:00.000Z"),
        })).toMatchObject({
            exact: null,
            fallback: {
                raw: "3小时前",
                precision: "hour",
                lowerBound: "2026-08-10T09:00:00.000Z",
            },
        });

        expect(createTemporalValue({ raw: "   " })).toBeNull();
    });

    it("keeps missing publisher ids as null without inventing identity", () => {
        expect(normalizePublisher({
            platformId: "  ",
            name: "RSS author",
            kind: "unknown",
        })).toEqual({
            platformId: null,
            name: "RSS author",
            handle: null,
            profileUrl: null,
            kind: "unknown",
            metrics: null,
        });
        expect(normalizePublisher(null)).toBeNull();
    });
});
