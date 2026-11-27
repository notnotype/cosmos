import {
    createBlockCommandSchema,
    createBoardCommandSchema,
    createSectionCommandSchema,
    moveBlockCommandSchema,
    pinSpotlightCommandSchema,
    setBlockVisibilityCommandSchema,
    updateBlockConfigCommandSchema,
    updateBoardCommandSchema,
    updateSectionCommandSchema,
    type CreateBlockCommand,
    type CreateBoardCommand,
    type CreateSectionCommand,
    type MoveBlockCommand,
    type PinSpotlightCommand,
    type SetBlockVisibilityCommand,
    type UpdateBlockConfigCommand,
    type UpdateBoardCommand,
    type UpdateSectionCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const createBoardPipe = new SchemaPipe<CreateBoardCommand>(createBoardCommandSchema);
export const updateBoardPipe = new SchemaPipe<UpdateBoardCommand>(updateBoardCommandSchema);
export const createSectionPipe = new SchemaPipe<CreateSectionCommand>(createSectionCommandSchema);
export const updateSectionPipe = new SchemaPipe<UpdateSectionCommand>(updateSectionCommandSchema);
export const createBlockPipe = new SchemaPipe<CreateBlockCommand>(createBlockCommandSchema);
export const updateBlockConfigPipe = new SchemaPipe<UpdateBlockConfigCommand>(updateBlockConfigCommandSchema);
export const moveBlockPipe = new SchemaPipe<MoveBlockCommand>(moveBlockCommandSchema);
export const setBlockVisibilityPipe = new SchemaPipe<SetBlockVisibilityCommand>(setBlockVisibilityCommandSchema);
export const pinSpotlightPipe = new SchemaPipe<PinSpotlightCommand>(pinSpotlightCommandSchema);

export type {
    CreateBlockCommand,
    CreateBoardCommand,
    CreateSectionCommand,
    MoveBlockCommand,
    PinSpotlightCommand,
    SetBlockVisibilityCommand,
    UpdateBlockConfigCommand,
    UpdateBoardCommand,
    UpdateSectionCommand,
};
