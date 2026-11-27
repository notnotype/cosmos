import {
    cancelRunCommandSchema,
    recoverRunCommandSchema,
    rerunRunCommandSchema,
    type CancelRunCommand,
    type RecoverRunCommand,
    type RerunRunCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const cancelRunPipe = new SchemaPipe<CancelRunCommand>(cancelRunCommandSchema, { defaultValue: {} });
export const recoverRunPipe = new SchemaPipe<RecoverRunCommand>(recoverRunCommandSchema, { defaultValue: {} });
export const rerunRunPipe = new SchemaPipe<RerunRunCommand>(rerunRunCommandSchema, { defaultValue: {} });
export type { CancelRunCommand, RecoverRunCommand, RerunRunCommand };
