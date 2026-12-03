import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
    createBackendCore,
    materializeDatabase,
    PrismaCosmosRepository,
    PrismaStoryMergeAdapter,
    releaseSchemaTemplates,
    requirePrismaTx,
    type SpotlightPlacementWriterPort,
    type TransactionContext,
} from "@cosmos/backend";
import { runIngestWorkflowOnce } from "../../fixtures/durable-ingest.fixtures.js";

describe("UnitOfWork cross-module atomic rollback", () => {
    const tempRoots: string[] = [];

    afterEach(async () => {
        for (const root of tempRoots.splice(0)) {
            await rm(root, { recursive: true, force: true });
        }
    });

    afterAll(async () => {
        await releaseSchemaTemplates();
    });

    it("rejects forged TransactionContext tokens outside PrismaUnitOfWork.run()", () => {
        const fakeTx = {} as TransactionContext;
        expect(() => requirePrismaTx(fakeTx)).toThrow(/PrismaUnitOfWork/);
    });

    it("passes the same TransactionContext to all ports and rolls back prior module writes when a later port fails", async () => {
        const root = await mkdtemp(join(tmpdir(), "cosmos-uow-rollback-"));
        tempRoots.push(root);
        await materializeDatabase(root);

        const core = createBackendCore({ dataRoot: root });
        const repo = new PrismaCosmosRepository(core);
        await repo.initialize();

        try {
            const source = await repo.createSource({
                name: "UoW Rollback Source",
                sourceDefinitionRef: "source.rss@1",
                operationId: "fetch",
                config: { fixturePath: "apps/backend/test/fixtures/rss/basic.xml" },
            });
            await runIngestWorkflowOnce(repo, {
                sourceId: source.id,
                connector: {
                    id: "rss",
                    description: "UoW RSS",
                    configVersion: "1",
                    capabilities: [],
                    validate: () => {},
                    fetchItems: async () => ({
                        nextCursor: null,
                        items: [
                            {
                                externalId: "uow-item-1",
                                title: "Canonical Story",
                                summary: "Canonical summary",
                                contentText: "Canonical body",
                                webUrl: "https://example.invalid/canonical",
                                kind: "article",
                                sourceLocator: { url: "https://example.invalid/canonical" },
                                rawPayload: JSON.stringify({ id: "1" }),
                                publishedAt: null,
                                updatedAt: null,
                                publisher: null,
                                metrics: null,
                                assets: [],
                            },
                            {
                                externalId: "uow-item-2",
                                title: "Obsolete Story",
                                summary: "Obsolete summary",
                                contentText: "Obsolete body",
                                webUrl: "https://example.invalid/obsolete",
                                kind: "article",
                                sourceLocator: { url: "https://example.invalid/obsolete" },
                                rawPayload: JSON.stringify({ id: "2" }),
                                publishedAt: null,
                                updatedAt: null,
                                publisher: null,
                                metrics: null,
                                assets: [],
                            },
                        ],
                    }),
                },
            });

            const feed = await repo.feed({ limit: 10 });
            const canonical = feed.items.find((item) => item.title === "Canonical Story");
            const obsolete = feed.items.find((item) => item.title === "Obsolete Story");
            expect(canonical).toBeDefined();
            expect(obsolete).toBeDefined();
            const canonicalStoryId = canonical!.storyId;
            const obsoleteStoryId = obsolete!.storyId;

            const topic = await repo.createTopic({
                title: "UoW Topic",
                purpose: "Test rollback",
                scope: null,
                seedStoryId: obsoleteStoryId,
            });
            expect(topic).not.toBeNull();
            const label = await repo.createLabel({ name: "uow-label" });
            await repo.attachLabel({
                labelId: label.id,
                targetType: "story",
                targetId: obsoleteStoryId,
            });

            const seenTxTokens = new Set<TransactionContext>();
            const originalEntryWriter = core.adapters.contentIngest;
            const originalOrgWriter = core.adapters.storyOrganizationWriter;

            const failingSpotlightWriter: SpotlightPlacementWriterPort = {
                async reassignTargetSpotlights(tx) {
                    seenTxTokens.add(tx);
                    // Throws AFTER content (Entry), topics (TopicMembership), entities (StoryEntity),
                    // and organize (LabelAssignment) have all written inside the same transaction.
                    throw new Error("Simulated mid-transaction spotlight failure");
                },
                loadStorySpotlightsForMigration: (...a) => core.adapters.boardContent.loadStorySpotlightsForMigration(...a),
                migrateStorySpotlights: (...a) => core.adapters.boardContent.migrateStorySpotlights(...a),
            };

            const instrumentedMerge = new PrismaStoryMergeAdapter(
                core.uow,
                core.adapters.domainEvents,
                {
                    assignEntryToStory: (tx, entryId, storyId) => {
                        seenTxTokens.add(tx);
                        return originalEntryWriter.assignEntryToStory(tx, entryId, storyId);
                    },
                    reassignEntriesByStory: (tx, obs, can) => {
                        seenTxTokens.add(tx);
                        return originalEntryWriter.reassignEntriesByStory(tx, obs, can);
                    },
                    reassignEntriesByIds: (tx, ids, succ) => {
                        seenTxTokens.add(tx);
                        return originalEntryWriter.reassignEntriesByIds(tx, ids, succ);
                    },
                },
                core.adapters.topicMemberships,
                core.adapters.entityLinks,
                {
                    reassignStoryOrganizationForMerge: (tx, input) => {
                        seenTxTokens.add(tx);
                        return originalOrgWriter.reassignStoryOrganizationForMerge(tx, input);
                    },
                    loadStoryUserStateForMigration: (...a) => originalOrgWriter.loadStoryUserStateForMigration(...a),
                    migrateStoryOrganizationState: (...a) => originalOrgWriter.migrateStoryOrganizationState(...a),
                },
                failingSpotlightWriter,
                core.adapters.storyRead,
            );

            await expect(
                instrumentedMerge.mergeStories({
                    canonicalStoryId,
                    obsoleteStoryIds: [obsoleteStoryId],
                }),
            ).rejects.toThrow("Simulated mid-transaction spotlight failure");

            // All participating module ports received the exact same TransactionContext instance.
            expect(seenTxTokens.size).toBe(1);

            // Verify EVERY preceding write across content, topics, organize, and story was rolled back!
            const obsoleteEntryAfter = await core.storage.prisma.entry.findUnique({
                where: { id: obsolete!.entryId },
            });
            expect(obsoleteEntryAfter?.storyId).toBe(obsoleteStoryId);

            const topicAfter = await repo.topic(topic!.topic.id);
            expect(topicAfter?.members.map((m) => m.storyId)).toEqual([obsoleteStoryId]);

            const labelAfter = await repo.label(label.id);
            expect(labelAfter?.assignedStories.map((s) => s.id)).toEqual([obsoleteStoryId]);

            const aliasAfter = await core.storage.prisma.storyAlias.findUnique({
                where: { id: obsoleteStoryId },
            });
            expect(aliasAfter).toBeNull();
        } finally {
            await repo.close();
        }
    });
});
