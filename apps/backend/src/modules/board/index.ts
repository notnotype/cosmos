export type {
    BoardTargetReaderPort,
    SpotlightPlacementWriterPort,
} from "./ports/board.port.js";
export { PrismaBoardsAdapter } from "./adapters/boards-adapter.js";
export { PrismaBoardContentAdapter } from "./adapters/board-content-adapter.js";
export { stringifyBlockConfig, toBoardBlock, toSpotlightPlacement } from "./adapters/board-helpers.js";
export type { BoardHttpPort } from "./ports/board-http.port.js";
export { BOARD_HTTP_PORT, BoardController } from "./controller/board.controller.js";
export { BoardModule, type BoardModuleOptions } from "./module.js";
