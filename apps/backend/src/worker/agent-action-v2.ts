import {
    createAgentInvocationV2Action,
    defaultPiAiClient,
    PiAiAgentInvocationV2Adapter,
    type AgentModelResolver,
    type PiAiClientV2,
} from "../modules/agent/index.js";
import { ActionExecutionError, type RegisteredAction } from "../modules/workflow/index.js";
import type { SecretStorePort } from "../shared/storage/index.js";

/**
 * `agent.invoke@2` 的 Worker 装配：模型与凭证都按 modelId 在调用时解析，不需要启动时固定的
 * Agent 配置。
 */
export function createWorkerAgentInvocationV2Action(dependencies: {
    models: AgentModelResolver;
    secrets: SecretStorePort;
    client?: PiAiClientV2;
}): RegisteredAction {
    return createAgentInvocationV2Action(new PiAiAgentInvocationV2Adapter({
        models: dependencies.models,
        secrets: {
            read: async (secretRef) => {
                try {
                    return await dependencies.secrets.read(secretRef);
                } catch {
                    throw new ActionExecutionError(
                        "authentication_required",
                        "The selected model connection credential could not be loaded.",
                        false,
                    );
                }
            },
        },
        client: dependencies.client ?? defaultPiAiClient,
    }));
}
