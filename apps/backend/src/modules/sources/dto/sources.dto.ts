import {
    connectorStateExportQuerySchema,
    connectorStateImportCommandSchema,
    createConnectionCommandSchema,
    createSourceCommandSchema,
    deleteSourceCommandSchema,
    sourceConfigProbeCommandSchema,
    updateCollectionPlanCommandSchema,
    updateConnectionCommandSchema,
    updateSourceCommandSchema,
    type ConnectorStateExportQuery,
    type ConnectorStateImportCommand,
    type CreateConnectionCommand,
    type CreateSourceCommand,
    type DeleteSourceCommand,
    type SourceConfigProbeCommand,
    type UpdateCollectionPlanCommand,
    type UpdateConnectionCommand,
    type UpdateSourceCommand,
} from "@cosmos/api-views";
import { SchemaPipe } from "../../../shared/http/index.js";

export const createSourcePipe = new SchemaPipe<CreateSourceCommand>(createSourceCommandSchema);
export const updateSourcePipe = new SchemaPipe<UpdateSourceCommand>(updateSourceCommandSchema);
export const deleteSourcePipe = new SchemaPipe<DeleteSourceCommand>(deleteSourceCommandSchema);
export const sourceConfigProbePipe = new SchemaPipe<SourceConfigProbeCommand>(sourceConfigProbeCommandSchema);
export const updateCollectionPlanPipe = new SchemaPipe<UpdateCollectionPlanCommand>(updateCollectionPlanCommandSchema);
export const createConnectionPipe = new SchemaPipe<CreateConnectionCommand>(createConnectionCommandSchema);
export const updateConnectionPipe = new SchemaPipe<UpdateConnectionCommand>(updateConnectionCommandSchema);
export const connectorStateExportQueryPipe = new SchemaPipe<ConnectorStateExportQuery>(connectorStateExportQuerySchema);

export { connectorStateImportCommandSchema };
export type {
    ConnectorStateExportQuery,
    ConnectorStateImportCommand,
    CreateConnectionCommand,
    CreateSourceCommand,
    DeleteSourceCommand,
    SourceConfigProbeCommand,
    UpdateCollectionPlanCommand,
    UpdateConnectionCommand,
    UpdateSourceCommand,
};
