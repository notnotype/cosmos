import type { StoryDetail, StoryUserStateMigrationResult } from "@cosmos/api-views";
import type { EntryStoryRelationType } from "../../../shared/primitives/index.js";
import type { StoryKeyFact, StoryTimeRange } from "../domain/story-representation.js";
import type { StoryKind, StorySubtypeRegistration } from "../domain/story-subtypes.js";

export interface StoryHttpPort {
    story(storyId: string): Promise<StoryDetail | null>;
    listStorySubtypes(input?: { kind?: StoryKind }): Promise<StorySubtypeRegistration[]>;
    moveEntryToStory(input: {
        entryId: string;
        storyId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
    updateStoryRevision(input: {
        storyId: string;
        baseRevisionId: string;
        title: string;
        summary: string | null;
        kind: StoryKind;
        subtype: string | null;
        timeRange?: StoryTimeRange | null;
        keyFacts?: readonly StoryKeyFact[] | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
    mergeStories(input: {
        canonicalStoryId: string;
        obsoleteStoryIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
    splitStory(input: {
        storyId: string;
        successors: readonly {
            title: string;
            summary: string | null;
            kind: StoryKind;
            subtype: string | null;
            timeRange?: StoryTimeRange | null;
            keyFacts?: readonly StoryKeyFact[] | null;
            entryIds: readonly string[];
            evidenceEntryIds: readonly string[];
            entityIds: readonly string[];
            topicIds: readonly string[];
        }[];
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
    migrateStoryUserState(input: {
        sourceStoryId: string;
        targetStoryId: string;
        favorite: boolean;
        readState?: boolean;
        labelIds: readonly string[];
        collectionIds: readonly string[];
        annotationIds: readonly string[];
        spotlightPlacementIds: readonly string[];
        actor?: string | null;
        reason?: string | null;
        basis?: string | null;
    }): Promise<StoryUserStateMigrationResult>;
    linkEntryStory(input: {
        entryId: string;
        storyId: string;
        relationType: EntryStoryRelationType;
        producer?: string | null;
        producerVersion?: string | null;
        confidence?: number | null;
        evidence?: string | null;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
    unlinkEntryStory(input: {
        entryId: string;
        storyId: string;
        actor?: string | null;
        reason?: string | null;
    }): Promise<StoryDetail | null>;
}
