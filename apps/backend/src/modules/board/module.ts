import "reflect-metadata";
import { Module, type DynamicModule } from "@nestjs/common";
import type { BoardHttpPort } from "./ports/board-http.port.js";
import { BOARD_HTTP_PORT, BoardController } from "./controller/board.controller.js";

export interface BoardModuleOptions {
    board: BoardHttpPort;
}

@Module({})
export class BoardModule {
    static register(options: BoardModuleOptions): DynamicModule {
        return {
            module: BoardModule,
            controllers: [BoardController],
            providers: [{ provide: BOARD_HTTP_PORT, useValue: options.board }],
        };
    }
}
