/** Connector 端口、租约、错误码与解析器（SPI 归属 `@cosmos/plugin-sdk`）。 */

export {
    ConnectorExecutionError,
    type ConnectionConnectorResolver,
    type ConnectorAuthorizationProbe,
    type ConnectorErrorCode,
    type ConnectorResolver,
    type ConnectorStateHandle,
    type IngestConnector,
} from "@cosmos/plugin-sdk";

export interface JobLease {
    jobId: string;
    leaseToken: string;
}
