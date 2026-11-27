import type { z } from "zod";
import {
    linkEntryStoryCommandSchema,
    mergeStoriesCommandSchema,
    migrateStoryUserStateCommandSchema,
    moveEntryToStoryCommandSchema,
    splitStoryCommandSchema,
    storyAgentCandidateDecisionSchema,
    storyAgentGenerationRequestSchema,
    storySubtypeQuerySchema,
    unlinkEntryStoryCommandSchema,
    updateStoryRevisionCommandSchema,
    type LinkEntryStoryCommand,
    type MergeStoriesCommand,
    type MigrateStoryUserStateCommand,
    type MoveEntryToStoryCommand,
    type SplitStoryCommand,
    type StoryAgentGenerationRequest,
    type StorySubtypeQuery,
    type UnlinkEntryStoryCommand,
    type UpdateStoryRevisionCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export type StoryAgentCandidateDecision = z.output<typeof storyAgentCandidateDecisionSchema>;

export const moveEntryToStoryPipe = new SchemaPipe<MoveEntryToStoryCommand>(moveEntryToStoryCommandSchema);
export const updateStoryRevisionPipe = new SchemaPipe<UpdateStoryRevisionCommand>(updateStoryRevisionCommandSchema);
export const mergeStoriesPipe = new SchemaPipe<MergeStoriesCommand>(mergeStoriesCommandSchema);
export const splitStoryPipe = new SchemaPipe<SplitStoryCommand>(splitStoryCommandSchema);
export const migrateStoryUserStatePipe = new SchemaPipe<MigrateStoryUserStateCommand>(migrateStoryUserStateCommandSchema);
export const storySubtypeQueryPipe = new SchemaPipe<StorySubtypeQuery>(storySubtypeQuerySchema);
export const linkEntryStoryPipe = new SchemaPipe<LinkEntryStoryCommand>(linkEntryStoryCommandSchema);
export const unlinkEntryStoryPipe = new SchemaPipe<UnlinkEntryStoryCommand>(unlinkEntryStoryCommandSchema);
export const storyAgentGenerationRequestPipe = new SchemaPipe<StoryAgentGenerationRequest>(
    storyAgentGenerationRequestSchema,
    {
        message: "A valid generation request and Idempotency-Key are required.",
        includeDetails: false,
    },
);
export const storyAgentCandidateDecisionPipe = new SchemaPipe<StoryAgentCandidateDecision>(
    storyAgentCandidateDecisionSchema,
    {
        message: "Invalid Story candidate decision.",
        includeDetails: false,
    },
);

export type {
    LinkEntryStoryCommand,
    MergeStoriesCommand,
    MigrateStoryUserStateCommand,
    MoveEntryToStoryCommand,
    SplitStoryCommand,
    StoryAgentGenerationRequest,
    StorySubtypeQuery,
    UnlinkEntryStoryCommand,
    UpdateStoryRevisionCommand,
};
