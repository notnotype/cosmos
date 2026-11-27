import {
    addTopicMemberCommandSchema,
    createTopicCommandSchema,
    mergeTopicsCommandSchema,
    removeTopicMemberCommandSchema,
    restoreTopicMemberCommandSchema,
    updateTopicCommandSchema,
    updateTopicMemberRoleCommandSchema,
    type AddTopicMemberCommand,
    type CreateTopicCommand,
    type MergeTopicsCommand,
    type RemoveTopicMemberCommand,
    type RestoreTopicMemberCommand,
    type UpdateTopicCommand,
    type UpdateTopicMemberRoleCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const createTopicPipe = new SchemaPipe<CreateTopicCommand>(createTopicCommandSchema);
export const updateTopicPipe = new SchemaPipe<UpdateTopicCommand>(updateTopicCommandSchema);
export const mergeTopicsPipe = new SchemaPipe<MergeTopicsCommand>(mergeTopicsCommandSchema);
export const addTopicMemberPipe = new SchemaPipe<AddTopicMemberCommand>(addTopicMemberCommandSchema);
export const updateTopicMemberRolePipe = new SchemaPipe<UpdateTopicMemberRoleCommand>(updateTopicMemberRoleCommandSchema);
export const removeTopicMemberPipe = new SchemaPipe<RemoveTopicMemberCommand>(removeTopicMemberCommandSchema);
export const restoreTopicMemberPipe = new SchemaPipe<RestoreTopicMemberCommand>(restoreTopicMemberCommandSchema);

export type {
    AddTopicMemberCommand,
    CreateTopicCommand,
    MergeTopicsCommand,
    RemoveTopicMemberCommand,
    RestoreTopicMemberCommand,
    UpdateTopicCommand,
    UpdateTopicMemberRoleCommand,
};
