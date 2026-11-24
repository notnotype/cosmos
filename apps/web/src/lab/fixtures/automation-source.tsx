import { fixtureTimestamp, labConnections, textProp, optionProp, labSourceDefinitionManifest, labBilibiliDefinitionManifest, labProbeResult } from "./shared";
import {useMemo, useState} from "react";
import {zodResolver} from "@hookform/resolvers/zod";
import {useForm} from "react-hook-form";
import type { HealthResponse } from "@cosmos/contracts";
import { SourceForm } from "@/features/automation/view/source-form";
import { sourceFormSchema, type ProbeState, type SourceDefinitionState, type SourceFormValues } from "@/features/automation/model/source-form-schema";
import {
    StatusSummary,
    type EventStreamState,
} from "@/features/system/view/status-summary";
import type {LabProps} from "../types";

export function renderSourceFormLab(props: LabProps) {
    return <SourceFormLabFixture props={props} />;
}

function SourceFormLabFixture({props}: {props: LabProps}) {
    const name = textProp(props, "name", "Cosmos RSS");
    const feedUrl = textProp(props, "feedUrl", "https://example.com/feed.xml");
    const manifests = [labSourceDefinitionManifest, labBilibiliDefinitionManifest];
    const [definitionRef, setDefinitionRef] = useState(labSourceDefinitionManifest.ref);
    const [operationId, setOperationId] = useState(labSourceDefinitionManifest.operationIds[0] ?? "fetch");
    const definitionState = optionProp<SourceDefinitionState["status"]>(
        props,
        "definitionState",
        "ready",
        ["ready", "loading", "error"] as const,
    );
    const probeState = optionProp<ProbeState["status"]>(
        props,
        "probeState",
        "idle",
        ["idle", "running", "succeeded", "failed", "timeout"] as const,
    );
    const values = useMemo<SourceFormValues>(
        () => ({
            name,
            scheduleIntervalMinutes: "30",
            connectionId: "",
            config: {feedUrl},
        }),
        [feedUrl, name],
    );
    const form = useForm<SourceFormValues>({
        resolver: zodResolver(sourceFormSchema),
        defaultValues: values,
        values,
    });
    // 与产品 hook 同口径（EXT-006）：换定义/换操作都丢掉旧配置字段。
    const resetConfig = (): void => {
        form.setValue("config", {});
    };
    const selectDefinition = (ref: string): void => {
        setDefinitionRef(ref);
        setOperationId(manifests.find((item) => item.ref === ref)?.operationIds[0] ?? "fetch");
        resetConfig();
    };
    const selectOperation = (next: string): void => {
        setOperationId(next);
        resetConfig();
    };
    const resolvedDefinitionState: SourceDefinitionState = definitionState === "ready"
        ? {status: "ready", manifests}
        : definitionState === "error"
        ? {status: "error", message: "无法连接服务（HTTP 503）。"}
        : {status: "loading"};
    const resolvedProbeState: ProbeState = probeState === "succeeded"
        ? {status: "succeeded", result: labProbeResult}
        : probeState === "failed"
        ? {status: "failed", message: "Feed 返回 404。"}
        : {status: probeState};
    return (
        <SourceForm
            form={form}
            definitionState={resolvedDefinitionState}
            selectedDefinitionRef={definitionRef}
            onSelectDefinition={selectDefinition}
            selectedOperationId={operationId}
            onSelectOperation={selectOperation}
            onSubmit={(event) => event.preventDefault()}
            onTest={() => undefined}
            probeState={resolvedProbeState}
            onRetryDefinition={() => undefined}
            connections={labConnections}
        />
    );
}

export function renderStatusSummaryLab(props: LabProps) {
    const healthState = optionProp(props, "health", "unknown", ["unknown", "ready", "failed"] as const);
    const eventStreamState = optionProp(
        props,
        "eventStreamState",
        "connecting",
        ["connecting", "connected", "unavailable"] as const,
    );
    const health: HealthResponse | null = healthState === "unknown"
        ? null
        : {
            status: "ok",
            service: "Cosmos fixture",
            version: "0.1.0",
            protocolVersion: "v1",
            workerStatus: healthState === "ready" ? "ready" : "stopped",
            storageStatus: healthState === "ready" ? "ready" : "failed",
            migrationStatus: healthState === "ready" ? "ready" : "failed",
            timestamp: fixtureTimestamp,
        };
    return (
        <StatusSummary
            eventStreamState={eventStreamState as EventStreamState}
            health={health}
            planSummary={textProp(props, "planSummary", "尚未配置采集计划")}
        />
    );
}

