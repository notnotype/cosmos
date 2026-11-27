import type { z } from "zod";
import {
    contentRebuildCommandSchema,
    contentSelectionCommandSchema,
    entryListQuerySchema,
    linkEntryRelationCommandSchema,
    mediaCleanupCommandSchema,
    searchQuerySchema,
    unlinkEntryRelationCommandSchema,
    type LinkEntryRelationCommand,
    type MediaCleanupCommand,
    type SearchQuery,
    type UnlinkEntryRelationCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export type ContentRebuildCommand = z.output<typeof contentRebuildCommandSchema>;
export type ContentSelectionCommand = z.output<typeof contentSelectionCommandSchema>;
export type EntryListQuery = z.output<typeof entryListQuerySchema>;

export const searchQueryPipe = new SchemaPipe<SearchQuery>(searchQuerySchema);
export const entryListQueryPipe = new SchemaPipe<EntryListQuery>(entryListQuerySchema);
export const contentRebuildPipe = new SchemaPipe<ContentRebuildCommand>(contentRebuildCommandSchema, {
    message: "Invalid content rebuild command.",
    includeDetails: false,
});
export const contentSelectionPipe = new SchemaPipe<ContentSelectionCommand>(contentSelectionCommandSchema, {
    message: "Invalid content selection command.",
    includeDetails: false,
});
export const linkEntryRelationPipe = new SchemaPipe<LinkEntryRelationCommand>(linkEntryRelationCommandSchema);
export const unlinkEntryRelationPipe = new SchemaPipe<UnlinkEntryRelationCommand>(unlinkEntryRelationCommandSchema);
export const mediaCleanupPipe = new SchemaPipe<MediaCleanupCommand>(mediaCleanupCommandSchema, {
    defaultValue: {},
    message: (error) => error.message,
    includeDetails: false,
});

export type {
    LinkEntryRelationCommand,
    MediaCleanupCommand,
    SearchQuery,
    UnlinkEntryRelationCommand,
};
