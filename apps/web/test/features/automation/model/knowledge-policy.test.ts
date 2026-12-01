import { describe, expect, it } from "vitest";

import {
    describeKnowledgePolicy,
    knowledgePolicyFormValues,
    parseKnowledgePolicyForm,
    type KnowledgePolicyFormValues,
} from "@/features/automation/model/knowledge-policy";
import { messages } from "@/shared/copy/messages";

function form(overrides: Partial<KnowledgePolicyFormValues> = {}): KnowledgePolicyFormValues {
    return {
        enabled: false,
        task: "story.summarize",
        maxStoriesPerRun: "3",
        includeRevised: false,
        ...overrides,
    };
}

describe("knowledge policy form", () => {
    it("defaults null and undefined policies to disabled summarize with limit 3", () => {
        expect(knowledgePolicyFormValues(null)).toEqual({
            enabled: false,
            task: "story.summarize",
            maxStoriesPerRun: "3",
            includeRevised: false,
        });
        expect(knowledgePolicyFormValues(undefined)).toEqual({
            enabled: false,
            task: "story.summarize",
            maxStoriesPerRun: "3",
            includeRevised: false,
        });
    });

    it("round-trips stored policy values into form values", () => {
        expect(knowledgePolicyFormValues({
            enabled: true,
            task: "story.extract-relations",
            maxStoriesPerRun: 12,
            includeRevised: true,
        })).toEqual({
            enabled: true,
            task: "story.extract-relations",
            maxStoriesPerRun: "12",
            includeRevised: true,
        });
    });

    it("accepts valid integer bounds from 1 to 20 and trims whitespace", () => {
        expect(parseKnowledgePolicyForm(form({
            enabled: true,
            task: "story.review-content-quality",
            maxStoriesPerRun: " 1 ",
            includeRevised: true,
        }))).toEqual({
            ok: true,
            policy: {
                enabled: true,
                task: "story.review-content-quality",
                maxStoriesPerRun: 1,
                includeRevised: true,
            },
        });

        expect(parseKnowledgePolicyForm(form({
            enabled: false,
            task: "story.summarize",
            maxStoriesPerRun: "20",
            includeRevised: false,
        }))).toEqual({
            ok: true,
            policy: {
                enabled: false,
                task: "story.summarize",
                maxStoriesPerRun: 20,
                includeRevised: false,
            },
        });
    });

    it("rejects out-of-range, decimal, empty, and non-numeric maxStoriesPerRun values", () => {
        const expectedError = {
            ok: false,
            message: messages.automation.knowledgePolicy.invalidMaxStories,
        };
        for (const invalid of ["0", "21", "1.5", "-1", "NaN", "abc", "", "   "]) {
            expect(parseKnowledgePolicyForm(form({ enabled: true, maxStoriesPerRun: invalid }))).toEqual(
                expectedError,
            );
        }
    });

    it("describes off, enabled without revised, and enabled with revised states", () => {
        expect(describeKnowledgePolicy(null)).toBe(messages.automation.knowledgePolicy.off);
        expect(describeKnowledgePolicy(undefined)).toBe(messages.automation.knowledgePolicy.off);
        expect(describeKnowledgePolicy({
            enabled: false,
            task: "story.summarize",
            maxStoriesPerRun: 5,
            includeRevised: true,
        })).toBe(messages.automation.knowledgePolicy.off);

        expect(describeKnowledgePolicy({
            enabled: true,
            task: "story.summarize",
            maxStoriesPerRun: 5,
            includeRevised: false,
        })).toBe("已开启 · 自动摘要与关键事实 · 每次最多 5 篇");

        expect(describeKnowledgePolicy({
            enabled: true,
            task: "story.extract-relations",
            maxStoriesPerRun: 2,
            includeRevised: true,
        })).toBe("已开启 · 提取条目关系 · 每次最多 2 篇（含修订）");
    });
});
