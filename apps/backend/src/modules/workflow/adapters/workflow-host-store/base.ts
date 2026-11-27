import { type RetryPolicy } from "@cosmos/api-views";
import { PrismaClient } from "@prisma/client";
import { type LoggerPort } from "../../application/index.js";
import { type PrismaOptions } from "./internals-core.js";
import { isPrismaOptions } from "./internals-activity.js";

export class PrismaWorkflowHostStoreBase {
    readonly prisma: PrismaClient;
    protected readonly logger?: LoggerPort;
    protected readonly actionRetryPolicies?: Readonly<Record<string, RetryPolicy>>;

    constructor(prisma: PrismaClient, options?: { logger?: LoggerPort; actionRetryPolicies?: Readonly<Record<string, RetryPolicy>> });
    constructor(options: PrismaOptions);
    constructor(
        input: PrismaClient | PrismaOptions,
        options?: { logger?: LoggerPort; actionRetryPolicies?: Readonly<Record<string, RetryPolicy>> },
    ) {
        if (isPrismaOptions(input)) {
            this.prisma = input.prisma;
            this.logger = input.logger;
            this.actionRetryPolicies = input.actionRetryPolicies;
        } else {
            this.prisma = input;
            this.logger = options?.logger;
            this.actionRetryPolicies = options?.actionRetryPolicies;
        }
    }

}
