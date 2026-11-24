import {describe, expect, it} from "vitest";

import {
    assertRegistryIntegrity,
    discoverPublicComponentModules,
} from "@/lab/registry-integrity";
import {
    labComponentDefinitions,
    labTokenDefinitions,
} from "@/lab/registry";

const expectedPublicModules = [
    "features/automation/view/collection-plan-list.tsx",
    "features/automation/view/connection-panel.tsx",
    "features/automation/view/run-control.tsx",
    "features/automation/view/run-history.tsx",
    "features/automation/view/source-form.tsx",
    "features/board/view/board-sortable-blocks.tsx",
    "features/board/view/board-view.tsx",
    "features/entities/view/entity-panel.tsx",
    "features/library/view/feed-browser.tsx",
    "features/models/view/default-model-panel.tsx",
    "features/models/view/model-details.tsx",
    "features/models/view/model-provider-panel.tsx",
    "features/models/view/provider-models-section.tsx",
    "features/models/view/story-agent-timeout-panel.tsx",
    "features/story/view/content-block-reader.tsx",
    "features/story/view/deep-read-panel.tsx",
    "features/story/view/story-agent-candidates.tsx",
    "features/story/view/story-edit-panel.tsx",
    "features/story/view/story-reading-content.tsx",
    "features/story/view/story-source-reader.tsx",
    "features/system/view/status-summary.tsx",
    "features/system/view/storage-panel.tsx",
    "features/system/view/system-output-block.tsx",
    "features/topics/view/topic-panel.tsx",
    "shared/theme/theme-switcher.tsx",
    "shared/ui/alert-dialog.tsx",
    "shared/ui/badge.tsx",
    "shared/ui/button.tsx",
    "shared/ui/card.tsx",
    "shared/ui/combobox.tsx",
    "shared/ui/dialog.tsx",
    "shared/ui/field.tsx",
    "shared/ui/input.tsx",
    "shared/ui/label.tsx",
    "shared/ui/menu.tsx",
    "shared/ui/select.tsx",
    "shared/ui/separator.tsx",
    "shared/ui/tabs.tsx",
    "shared/ui/textarea.tsx",
    "shared/ui/toast.tsx",
    "shared/ui/tooltip.tsx",
] as const;

describe("component lab registry", () => {
    it("registers every reusable public module with a default scene", () => {
        const report = assertRegistryIntegrity({
            componentDefinitions: labComponentDefinitions,
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures).toEqual([]);
        expect(labComponentDefinitions).toHaveLength(expectedPublicModules.length);
        expect(labComponentDefinitions.every((definition) => definition.defaultSceneId.length > 0)).toBe(true);
    });

    it("has one definition for each public module", () => {
        const modulePaths = labComponentDefinitions.map((definition) => definition.modulePath);

        expect(new Set(modulePaths).size).toBe(modulePaths.length);
        expect(modulePaths.toSorted()).toEqual(expectedPublicModules.toSorted());
    });

    it("keeps deep read recovery, evidence and keyboard scenarios registered", () => {
        const definition = labComponentDefinitions.find((item) => item.id === "story-deep-read")!;
        expect(definition.scenes.map((scene) => scene.id)).toEqual(["idle", "generating", "failed", "conflict", "success", "long", "versions", "missing-evidence", "missing-block", "keyboard"]);
    });

    it("keeps model selection out of connection panel scenes and controls", () => {
        const definition = labComponentDefinitions.find((item) => item.id === "connection-panel")!;
        const stateControl = definition.controls.find((item) => item.name === "state")!;

        expect(definition.scenes.map((scene) => scene.id)).toEqual(["populated", "empty"]);
        expect(stateControl).toMatchObject({kind: "select", options: ["populated", "empty"]});
    });

    it("uses unique component and scene identifiers", () => {
        const componentIds = labComponentDefinitions.map((definition) => definition.id);
        const sceneIds = labComponentDefinitions.flatMap((definition) =>
            definition.scenes.map((scene) => `${definition.id}:${scene.id}`),
        );

        expect(new Set(componentIds).size).toBe(componentIds.length);
        expect(new Set(sceneIds).size).toBe(sceneIds.length);
    });

    it("keeps scenario defaults inside each control schema", () => {
        for (const definition of labComponentDefinitions) {
            for (const scene of definition.scenes) {
                for (const control of definition.controls) {
                    expect(Object.hasOwn(scene.props, control.name)).toBe(true);
                }
            }
        }
    });

    it("only exposes registered design tokens", () => {
        const knownTokens = new Set(labTokenDefinitions.map((token) => token.name));

        for (const definition of labComponentDefinitions) {
            for (const token of definition.tokens) {
                expect(knownTokens.has(token)).toBe(true);
            }
        }
    });

    it("discovers the same public modules that the registry owns", () => {
        const discovered = discoverPublicComponentModules(
            new URL("../../../../", import.meta.url),
        );

        expect(discovered).toEqual(expectedPublicModules.toSorted());
        expect(labComponentDefinitions.map((definition) => definition.modulePath).toSorted())
            .toEqual(discovered.toSorted());
    });
    it("reports duplicate component identifiers", () => {
        const first = labComponentDefinitions[0];
        const report = assertRegistryIntegrity({
            componentDefinitions: [
                ...labComponentDefinitions,
                {...first},
            ],
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("multiple definitions"))).toBe(true);
    });

    it("reports a missing default scene", () => {
        const first = labComponentDefinitions[0];
        const report = assertRegistryIntegrity({
            componentDefinitions: [
                {...first, defaultSceneId: "missing-scene"},
                ...labComponentDefinitions.slice(1),
            ],
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("default scene"))).toBe(true);
    });

    it("rejects a select default outside its options", () => {
        const first = labComponentDefinitions.find((definition) => definition.id === "status-summary")!;
        const report = assertRegistryIntegrity({
            componentDefinitions: [{
                ...first,
                controls: first.controls.map((control) => control.name === "health"
                    ? {...control, defaultValue: "invalid"}
                    : control),
            }, ...labComponentDefinitions.filter((definition) => definition !== first)],
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("default value"))).toBe(true);
    });

    it("rejects a select scene value outside its options", () => {
        const first = labComponentDefinitions.find((definition) => definition.id === "status-summary")!;
        const report = assertRegistryIntegrity({
            componentDefinitions: [{
                ...first,
                scenes: first.scenes.map((scene, index) => index === 0
                    ? {...scene, props: {...scene.props, health: "invalid"}}
                    : scene),
            }, ...labComponentDefinitions.filter((definition) => definition !== first)],
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("scene value"))).toBe(true);
    });

    it("rejects a boolean scene value with the wrong primitive type", () => {
        const first = labComponentDefinitions.find((definition) => definition.id === "collection-plan-list")!;
        const report = assertRegistryIntegrity({
            componentDefinitions: [{
                ...first,
                scenes: first.scenes.map((scene, index) => index === 0
                    ? {...scene, props: {...scene.props, enabled: "true"}}
                    : scene),
            }, ...labComponentDefinitions.filter((definition) => definition !== first)],
            tokenDefinitions: labTokenDefinitions,
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("boolean"))).toBe(true);
    });

    it("rejects an invalid registered token default", () => {
        const report = assertRegistryIntegrity({
            componentDefinitions: labComponentDefinitions,
            tokenDefinitions: labTokenDefinitions.map((token, index) => index === 0
                ? {...token, defaultValue: "red; color: blue"}
                : token),
            publicModules: expectedPublicModules,
        });

        expect(report.failures.some((failure) => failure.includes("invalid default value"))).toBe(true);
    });
});
