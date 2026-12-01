"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { messages } from "@/shared/copy/messages";
import { client } from "@/shared/model/client";

import { AnnotationsSection } from "@/features/organize/view/sections/annotations-section";
import { CollectionsSection } from "@/features/organize/view/sections/collections-section";
import { FavoritesSection } from "@/features/organize/view/sections/favorites-section";
import { LabelsSection } from "@/features/organize/view/sections/labels-section";
import { ViewsSection } from "@/features/organize/view/sections/views-section";
import { ArtifactsSection } from "@/features/organize/view/sections/artifacts-section";
import { CandidatesSection } from "@/features/organize/view/sections/candidates-section";

/*
 * 整理：用户组织五个分区一页内并列（D6）。
 *
 * 分区用 query（`?tab=`）而不是路径段——它们是同一页内的分区，不是独立页面，这样
 * URL 层级与导航层级仍然一致（ADR-0029 决策 3）。刷新与分享都保留当前分区。
 *
 * 一个页面一处 ToastHost：五个分区的写命令回执都走它，各自不重复挂宿主。
 */

const TABS = [
    { id: "labels", label: messages.organize.tabs.labels },
    { id: "collections", label: messages.organize.tabs.collections },
    { id: "favorites", label: messages.organize.tabs.favorites },
    { id: "annotations", label: messages.organize.tabs.annotations },
    { id: "views", label: messages.organize.tabs.views },
    { id: "artifacts", label: messages.organize.tabs.artifacts },
    { id: "candidates", label: messages.organize.tabs.candidates },
] as const;

type TabId = (typeof TABS)[number]["id"];

function isTabId(value: string | null): value is TabId {
    return TABS.some((tab) => tab.id === value);
}

function OrganizeSections() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const requested = searchParams.get("tab");
    const active: TabId = isTabId(requested) ? requested : "labels";

    const select = (next: string): void => {
        // 默认分区不进 URL，保持地址干净；其它分区写进 query 以便刷新与分享。
        router.replace(next === "labels" ? "/organize" : `/organize?tab=${next}`, { scroll: false });
    };

    /*
     * Provider 与宿主由 `(shell)/layout.tsx` 提供（全内容组共用一处），这里只负责页面。
     * 五个分区的写回执都走 `useToast`，各自不重复挂宿主。
     */
    return (
        <div className="flex w-full flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-[15px] font-medium">{messages.organize.title}</h1>
                <span className="text-[12px] text-muted-foreground">
                    {messages.organize.description}
                </span>
            </div>

                <Tabs onValueChange={select} value={active}>
                    <TabsList className="flex-wrap">
                        {TABS.map((tab) => (
                            <TabsTrigger key={tab.id} value={tab.id}>
                                {tab.label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    <TabsContent value="labels">
                        <LabelsSection client={client} />
                    </TabsContent>
                    <TabsContent value="collections">
                        <CollectionsSection client={client} />
                    </TabsContent>
                    <TabsContent value="favorites">
                        <FavoritesSection client={client} />
                    </TabsContent>
                    <TabsContent value="annotations">
                        <AnnotationsSection client={client} />
                    </TabsContent>
                    <TabsContent value="views">
                        <ViewsSection client={client} />
                    </TabsContent>
                    <TabsContent value="artifacts">
                        <ArtifactsSection client={client} />
                    </TabsContent>
                    <TabsContent value="candidates">
                        <CandidatesSection client={client} />
                    </TabsContent>
                </Tabs>
        </div>
    );
}

export function OrganizePage() {
    return (
        <Suspense fallback={<p className="text-[13px] text-muted-foreground">{messages.common.loading}</p>}>
            <OrganizeSections />
        </Suspense>
    );
}
