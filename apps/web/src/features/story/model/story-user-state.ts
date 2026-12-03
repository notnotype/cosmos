/** The Story-target state currently sitting on one member of the split family. */
type NamedRef = { id: string; name: string };

/** The Story-target state currently sitting on one member of the split family. */
export type StoryUserStateSnapshot = {
    favorite: boolean;
    readState?: boolean;
    labels: readonly NamedRef[];
    collections: readonly NamedRef[];
    annotations: readonly NamedRef[];
    placements: readonly NamedRef[];
};
