import { hashValue, type EntityType } from "../../../shared/primitives/index.js";

export interface EntityRevisionContent {
    name: string;
    type: EntityType;
}

export function fingerprintEntityRevision(input: EntityRevisionContent): string {
    return hashValue(JSON.stringify({
        name: input.name,
        type: input.type,
    }));
}
