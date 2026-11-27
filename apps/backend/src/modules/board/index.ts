export type {
    BoardTargetReaderPort,
    SpotlightPlacementWriterPort,
} from "./ports/board.port.js";
export { PrismaBoardsAdapter } from "./adapters/boards-adapter.js";
export { PrismaBoardContentAdapter } from "./adapters/board-content-adapter.js";
export { stringifyBlockConfig, toBoardBlock, toSpotlightPlacement } from "./adapters/board-helpers.js";
