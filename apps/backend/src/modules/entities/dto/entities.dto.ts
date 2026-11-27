import {
    addEntityAliasCommandSchema,
    createEntityCommandSchema,
    createEntityRelationCommandSchema,
    linkStoryEntityCommandSchema,
    removeEntityAliasCommandSchema,
    removeEntityRelationCommandSchema,
    unlinkStoryEntityCommandSchema,
    updateEntityCommandSchema,
    type AddEntityAliasCommand,
    type CreateEntityCommand,
    type CreateEntityRelationCommand,
    type LinkStoryEntityCommand,
    type RemoveEntityAliasCommand,
    type RemoveEntityRelationCommand,
    type UnlinkStoryEntityCommand,
    type UpdateEntityCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const createEntityPipe = new SchemaPipe<CreateEntityCommand>(createEntityCommandSchema);
export const updateEntityPipe = new SchemaPipe<UpdateEntityCommand>(updateEntityCommandSchema);
export const addEntityAliasPipe = new SchemaPipe<AddEntityAliasCommand>(addEntityAliasCommandSchema);
export const removeEntityAliasPipe = new SchemaPipe<RemoveEntityAliasCommand>(removeEntityAliasCommandSchema);
export const linkStoryEntityPipe = new SchemaPipe<LinkStoryEntityCommand>(linkStoryEntityCommandSchema);
export const unlinkStoryEntityPipe = new SchemaPipe<UnlinkStoryEntityCommand>(unlinkStoryEntityCommandSchema);
export const createEntityRelationPipe = new SchemaPipe<CreateEntityRelationCommand>(createEntityRelationCommandSchema);
export const removeEntityRelationPipe = new SchemaPipe<RemoveEntityRelationCommand>(removeEntityRelationCommandSchema);

export type {
    AddEntityAliasCommand,
    CreateEntityCommand,
    CreateEntityRelationCommand,
    LinkStoryEntityCommand,
    RemoveEntityAliasCommand,
    RemoveEntityRelationCommand,
    UnlinkStoryEntityCommand,
    UpdateEntityCommand,
};
