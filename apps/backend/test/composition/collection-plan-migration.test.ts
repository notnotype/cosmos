import { describe, expect, it } from "vitest";

import { withRepository } from "../fixtures/storage-index.fixtures.js";

type ColumnInfo = { name: string; notnull: number | bigint };

describe("CollectionPlan expand 迁移 (ADR-0023 决策 2)", () => {
    it("建出计划表，给 WorkflowRun/Checkpoint/TriggerBinding 保留可空计划列，且已移除旧 Run 表", async () => {
        await withRepository("collection-plan", async (repository) => {
            const planColumns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                `PRAGMA table_info("CollectionPlan")`,
            );
            expect(planColumns.map((column) => column.name)).toEqual(expect.arrayContaining([
                "id",
                "name",
                "sourceId",
                "connectionId",
                "mediaPolicyJson",
                "knowledgePolicyJson",
                "overlapPolicy",
                "enabled",
                "revision",
                "createdAt",
                "updatedAt",
            ]));

            const knowledgePolicyCol = planColumns.find((column) => column.name === "knowledgePolicyJson");
            expect(knowledgePolicyCol, "CollectionPlan.knowledgePolicyJson 必须存在").toBeDefined();
            expect(Number(knowledgePolicyCol?.notnull), "CollectionPlan.knowledgePolicyJson 必须可空").toBe(0);

            for (const table of ["WorkflowRun", "Checkpoint", "TriggerBinding"]) {
                const columns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                    `PRAGMA table_info("${table}")`,
                );
                const planId = columns.find((column) => column.name === "planId");
                expect(planId, `${table}.planId 必须存在`).toBeDefined();
                expect(Number(planId?.notnull), `${table}.planId 必须可空`).toBe(0);
            }
            const legacyRunColumns = await repository.prisma.$queryRawUnsafe<ColumnInfo[]>(
                `PRAGMA table_info("Run")`,
            );
            expect(legacyRunColumns, "旧 Run 表已由第 50 号迁移移除").toEqual([]);
        });
    });

    it("计划与采集目标一对一：同一目标的第二个计划被数据库拒绝", async () => {
        await withRepository("collection-plan", async (repository) => {
            // 创建来源已经带出默认计划（切片 1c-1a），这里要证明的是第二个计划进不来，
            // 而不是靠调用方自觉维持一对一。
            const source = await repository.createSource({
                name: "Bilibili 动态",
                sourceDefinitionRef: "source.fixture-rss@1",
                operationId: "fetch",
                config: {},
            });

            await expect(repository.prisma.collectionPlan.create({
                data: { id: "plan-2", name: "同一目标的第二个计划", sourceId: source.id },
            })).rejects.toThrow(/Unique constraint/);
        });
    });
});
