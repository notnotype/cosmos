import { fixtureTimestamp, textProp, optionProp } from "./shared";
import {zodResolver} from "@hookform/resolvers/zod";
import {useForm} from "react-hook-form";
import type { FeedItem } from "@cosmos/contracts";
import { FeedBrowser } from "@/features/library/view/feed-browser";
import { searchSchema, type SearchFormValues } from "@/features/library/model/search-form";
import type {LabProps} from "../types";

export function renderFeedBrowserLab(props: LabProps) {
    return <FeedBrowserLabFixture props={props} />;
}

function FeedBrowserLabFixture({props}: {props: LabProps}) {
    const form = useForm<SearchFormValues>({
        resolver: zodResolver(searchSchema),
        defaultValues: {
            text: "",
            sourceId: "",
            publishedAfter: "",
            publishedBefore: "",
            labelIds: [],
            topicIds: [],
        },
    });
    const state = optionProp(props, "state", "populated", ["loading", "empty", "populated"] as const);
    const feed: readonly FeedItem[] = state === "populated"
        ? [{
            storyId: "story-fixture",
            storyKind: "document",
            title: textProp(props, "title", "Cosmos fixture story"),
            summary: "A synthetic Feed item for the component laboratory.",
            entryId: "entry-fixture",
            sourceId: "source-fixture",
            sourceName: "Cosmos fixture",
            sourceKind: "fixture-rss",
            revisionId: "revision-fixture",
            publishedAt: fixtureTimestamp,
            assets: [],
        }]
        : [];
    return (
        <FeedBrowser
            feed={feed}
            loading={state === "loading"}
            onLoadMore={async () => undefined}
            onOpenStory={async () => undefined}
            onSubmit={(event) => event.preventDefault()}
            searchForm={form}
            nextCursor={state === "populated" ? "fixture-next" : null}
            labels={[{id: "label-fixture", name: "开发"}]}
            topics={[{
                id: "topic-fixture",
                revisionId: "revision-topic-fixture",
                title: "Cosmos fixture topic",
                purpose: "一个用于组件检查的合成 Topic。",
                scope: null,
                memberCount: 1,
                updatedAt: fixtureTimestamp,
            }]}
            sources={[{
                id: "source-fixture",
                name: "Cosmos fixture",
                sourceDefinitionRef: "source.fixture-rss@1",
                operationId: "fetch",
                connectorId: "fixture-rss",
                kind: "fixture-rss",
                config: {fixturePath: "fixtures/rss/basic.xml"},
                enabled: true,
                mediaPolicy: null,
                revisionId: "source-fixture:1",
                createdAt: fixtureTimestamp,
                updatedAt: fixtureTimestamp,
                lastRunAt: null,
                lastError: null,
                planId: "plan:source-fixture",
                planRevisionId: "plan:source-fixture:1",
                connectionId: null,
                scheduleIntervalMs: null,
            }]}
        />
    );
}

