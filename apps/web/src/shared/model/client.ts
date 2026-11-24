import {
    CosmosTransportError,
    HttpCosmosClient,
} from "@cosmos/transport-http";

import { messages } from "@/shared/copy/messages";

/** 产品 API 客户端单例；取数逻辑归各域 Model，View 不得直接引用本模块。 */
export const client = new HttpCosmosClient({
    baseUrl: process.env.NEXT_PUBLIC_COSMOS_API_URL ?? "",
});

export function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

export function readError(error: unknown): string {
    if (error instanceof CosmosTransportError) {
        return messages.notices.requestFailed(error.status);
    }
    return error instanceof Error ? error.message : messages.notices.unknownError;
}

export function toBoundaryIso(
    value: string | undefined,
    endOfDay: boolean,
): string | undefined {
    if (!value) {
        return undefined;
    }
    const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
    return new Date(`${value}${suffix}`).toISOString();
}

/** 视图条件存的是 canonical ISO 时间；日期输入框只接受 YYYY-MM-DD 前缀。 */
export function toDateInputValue(value: string | null): string {
    if (!value) {
        return "";
    }
    const match = /^(\d{4}-\d{2}-\d{2})/u.exec(value);
    return match ? match[1] : "";
}
