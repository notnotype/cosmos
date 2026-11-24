/**
 * 实验室夹具按关注点分批：数据与取值 helper 在 `./fixtures/shared`，渲染入口按域分组。
 * 本文件只是稳定入口，调用方（registry 与各 scene 夹具）继续从 `product-fixtures` 取。
 */
export {
    labBilibiliDefinitionManifest,
    labConnections,
    labProbeResult,
    labSourceDefinitionManifest,
    labStorySubtypeOptions,
    optionProp,
} from "@/lab/fixtures/shared";
export { renderSourceFormLab, renderStatusSummaryLab } from "@/lab/fixtures/automation-source";
export {
    renderCollectionPlanListLab,
    renderConnectionPanelLab,
    renderRunControlLab,
    renderRunHistoryLab,
    renderStoragePanelLab,
} from "@/lab/fixtures/automation-runs";
export { renderFeedBrowserLab } from "@/lab/fixtures/library";
export {
    renderEntityPanelLab,
    renderStoryEditPanelLab,
    renderStoryReadingContentLab,
    renderThemeSwitcherLab,
    renderTopicPanelLab,
    storyLabFixture,
} from "@/lab/fixtures/story";
export { renderBoardBlockListLab, renderBoardViewLab } from "@/lab/fixtures/board";
