import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import {
    collectionPlanWebhookEntryPath,
    type CollectionPlanSnapshot,
    type CollectionPlanWebhookEntry,
} from "@cosmos/api-views";
import type { LoggerPort } from "@cosmos/plugin-sdk";
import type { PrismaClient } from "@prisma/client";
import { CollectionPlanNotFoundError } from "../../../shared/primitives/index.js";
import type { SecretStorePort } from "../../../shared/storage/index.js";
import type { PrismaCollectionPlansAdapter } from "./collection-plans-adapter.js";

export interface CollectionPlanWebhookEntryTarget {
    planId: string;
    sourceId: string;
    bindingId: string;
    secretRef: string | null;
    planEnabled: boolean;
    bindingEnabled: boolean;
}

export class PrismaWebhookEntriesAdapter {
    constructor(
        private readonly prisma: PrismaClient,
        private readonly secrets: SecretStorePort,
        private readonly plans: PrismaCollectionPlansAdapter,
        private readonly logger?: LoggerPort,
    ) {}

    async rotateCollectionPlanWebhookEntry(planId: string): Promise<CollectionPlanWebhookEntry> {
        const plan = await this.prisma.collectionPlan.findFirst({
            where: { id: planId, source: { deletedAt: null } },
            include: { triggerBindings: true },
        });
        if (!plan) throw new CollectionPlanNotFoundError(planId);
        const existing = plan.triggerBindings.find((binding) => binding.kind === "webhook") ?? null;

        const token = randomBytes(24).toString("base64url");
        const credential = randomBytes(32).toString("base64url");
        const secretRef = `secret:webhook-${randomUUID()}`;
        await this.secrets.put(secretRef, credential);
        try {
            if (existing) {
                await this.prisma.triggerBinding.update({
                    where: { id: existing.id },
                    data: { webhookToken: token, secretRef, revision: { increment: 1 } },
                });
            } else {
                await this.prisma.triggerBinding.create({
                    data: {
                        sourceId: plan.sourceId,
                        planId: plan.id,
                        kind: "webhook",
                        configJson: JSON.stringify({}),
                        enabled: true,
                        revision: 1,
                        webhookToken: token,
                        secretRef,
                    },
                });
            }
        } catch (error) {
            await this.secrets.delete(secretRef).catch(() => false);
            throw error;
        }
        if (existing?.secretRef && existing.secretRef !== secretRef) {
            const deleted = await this.secrets.delete(existing.secretRef).catch(() => false);
            if (!deleted) {
                this.logger?.warn("collection_plan.webhook.secret_orphaned", {
                    planId: plan.id,
                    secretRef: existing.secretRef,
                });
            }
        }
        return { planId: plan.id, entryPath: collectionPlanWebhookEntryPath(token), credential };
    }

    async revokeCollectionPlanWebhookEntry(planId: string): Promise<CollectionPlanSnapshot> {
        const plan = await this.prisma.collectionPlan.findFirst({
            where: { id: planId, source: { deletedAt: null } },
            include: { triggerBindings: true },
        });
        if (!plan) throw new CollectionPlanNotFoundError(planId);
        const existing = plan.triggerBindings.find((binding) => binding.kind === "webhook") ?? null;
        if (existing) {
            await this.prisma.triggerBinding.delete({ where: { id: existing.id } });
            if (existing.secretRef) {
                const deleted = await this.secrets.delete(existing.secretRef).catch(() => false);
                if (!deleted) {
                    this.logger?.warn("collection_plan.webhook.secret_orphaned", {
                        planId: plan.id,
                        secretRef: existing.secretRef,
                    });
                }
            }
        }
        const snapshot = await this.plans.getCollectionPlan(planId);
        if (!snapshot) throw new CollectionPlanNotFoundError(planId);
        return snapshot;
    }

    async resolveCollectionPlanWebhookEntry(token: string): Promise<CollectionPlanWebhookEntryTarget | null> {
        const trimmed = token.trim();
        if (!trimmed) return null;
        const binding = await this.prisma.triggerBinding.findFirst({
            where: { webhookToken: trimmed, kind: "webhook" },
            include: { plan: { include: { source: { select: { deletedAt: true } } } } },
        });
        if (!binding?.plan || binding.plan.source.deletedAt !== null) return null;
        return {
            planId: binding.plan.id,
            sourceId: binding.plan.sourceId,
            bindingId: binding.id,
            secretRef: binding.secretRef,
            planEnabled: binding.plan.enabled,
            bindingEnabled: binding.enabled,
        };
    }

    async verifyCollectionPlanWebhookCredential(secretRef: string, credential: string): Promise<boolean> {
        let stored: string | null;
        try {
            stored = await this.secrets.read(secretRef);
        } catch (error) {
            this.logger?.warn("collection_plan.webhook.secret_read_failed", {
                secretRef,
                errorCode: error instanceof Error && "code" in error && typeof error.code === "string"
                    ? error.code
                    : "unknown",
            });
            return false;
        }
        if (stored === null) return false;
        const expected = createHash("sha256").update(stored, "utf8").digest();
        const provided = createHash("sha256").update(credential, "utf8").digest();
        return timingSafeEqual(expected, provided);
    }
}
