"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Pin, Sparkles, SquarePen, Trash2 } from "lucide-react";
import { useState } from "react";
import { workspaceLimits } from "@cosmos/api-views";

import {
    WORKSPACE_KIND_OPTIONS,
    workspaceErrorMessage,
    workspaceFreshnessLabel,
    workspaceKindLabel,
    workspaceRefreshScheduleLabel,
} from "@/features/workspaces/model/workspace-helpers";
import { WorkspaceBindingsPanel } from "@/features/workspaces/view/sections/workspace-bindings-panel";
import { WorkspaceInteractionPanel } from "@/features/workspaces/view/sections/workspace-interaction-panel";
import { WorkspaceRefreshPolicyFields } from "@/features/workspaces/view/sections/workspace-refresh-policy-fields";
import { WorkspaceReportView } from "@/features/workspaces/view/sections/workspace-report-view";
import { useWorkspaceDetail } from "@/features/workspaces/viewmodel/use-workspace-detail";
import { messages } from "@/shared/copy/messages";
import { client } from "@/shared/model/client";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/shared/ui/alert-dialog";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/shared/ui/dialog";
import { Input } from "@/shared/ui/input";
import { Textarea } from "@/shared/ui/textarea";

const copy = messages.workspaces;
const KIND_OPTIONS = WORKSPACE_KIND_OPTIONS;

export function WorkspaceDetailPage({ workspaceId }: { workspaceId: string }) {
    const router = useRouter();
    const detail = useWorkspaceDetail(workspaceId, client);
    const [editOpen, setEditOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);

    const handleSaveMetadata = async (event: React.FormEvent) => {
        event.preventDefault();
        const ok = await detail.saveMetadata();
        if (ok) {
            setEditOpen(false);
        }
    };

    const handleDelete = async () => {
        const ok = await detail.deleteWorkspace();
        if (ok) {
            router.push("/workspaces");
        } else {
            setDeleteOpen(false);
        }
    };

    const { workspace, generation } = detail;

    return (
        <div className="flex w-full flex-col gap-5">
            <Link
                className="inline-flex w-fit items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                href="/workspaces"
            >
                <ArrowLeft aria-hidden className="size-3.5" strokeWidth={1.75} />
                {copy.backToList}
            </Link>

            {detail.loading && !workspace ? (
                <p className="text-[13px] text-muted-foreground" role="status">
                    {copy.detail.loading}
                </p>
            ) : detail.notFound ? (
                <div className="rounded-[var(--radius-card)] border border-dashed border-border px-4 py-10 text-center">
                    <p className="text-[13px] font-medium">{copy.detail.notFound}</p>
                </div>
            ) : detail.error && !workspace ? (
                <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                    role="alert"
                >
                    <span>{detail.error}</span>
                    <Button
                        onClick={() => void detail.reload()}
                        size="xs"
                        type="button"
                        variant="outline"
                    >
                        {copy.detail.retry}
                    </Button>
                </div>
            ) : workspace ? (
                <>
                    <header className="space-y-3 border-b border-border pb-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Badge variant="secondary">
                                        {workspaceKindLabel(workspace.kind)}
                                    </Badge>
                                    <Badge variant="outline">
                                        {workspaceFreshnessLabel(workspace.freshness)}
                                    </Badge>
                                    {workspaceRefreshScheduleLabel(workspace.refreshPolicy) && (
                                        <Badge variant="outline">
                                            {workspaceRefreshScheduleLabel(workspace.refreshPolicy)}
                                        </Badge>
                                    )}
                                </div>
                                <h1 className="font-display text-2xl font-semibold">
                                    {workspace.title}
                                </h1>
                                {workspace.description && (
                                    <p className="text-[13px] leading-6 text-muted-foreground">
                                        {workspace.description}
                                    </p>
                                )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                                <Button
                                    onClick={() => setEditOpen(true)}
                                    size="sm"
                                    type="button"
                                    variant="outline"
                                >
                                    <SquarePen data-icon="inline-start" />
                                    {copy.detail.edit}
                                </Button>
                                <Button
                                    disabled={detail.pinning}
                                    onClick={() => void detail.pinToSpotlight()}
                                    size="sm"
                                    type="button"
                                    variant="outline"
                                >
                                    <Pin data-icon="inline-start" />
                                    {copy.detail.pinToSpotlight}
                                </Button>
                                {detail.canCancelGeneration ? (
                                    <Button
                                        disabled={detail.cancellingGeneration}
                                        onClick={() => void detail.cancelGeneration()}
                                        size="sm"
                                        type="button"
                                        variant="destructive"
                                    >
                                        {detail.cancellingGeneration
                                            ? copy.detail.cancelling
                                            : copy.detail.cancelGeneration}
                                    </Button>
                                ) : (
                                    <Button
                                        disabled={detail.generationActive}
                                        onClick={() => void detail.startGeneration()}
                                        size="sm"
                                        type="button"
                                    >
                                        <Sparkles data-icon="inline-start" />
                                        {workspace.currentRevision
                                            ? copy.detail.regenerate
                                            : copy.detail.generate}
                                    </Button>
                                )}
                                <Button
                                    disabled={detail.deleting}
                                    onClick={() => setDeleteOpen(true)}
                                    size="sm"
                                    type="button"
                                    variant="ghost"
                                >
                                    <Trash2 data-icon="inline-start" />
                                    {copy.detail.delete}
                                </Button>
                            </div>
                        </div>

                        {detail.hasLiveUpdate && (
                            <div
                                className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-muted/50 p-3 text-[13px]"
                                role="status"
                            >
                                <span>{copy.detail.liveUpdatedNotice}</span>
                                <Button
                                    onClick={() => void detail.reload()}
                                    size="xs"
                                    type="button"
                                    variant="outline"
                                >
                                    {copy.detail.liveUpdatedRefresh}
                                </Button>
                            </div>
                        )}

                        {detail.error && (
                            <div
                                className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                                role="alert"
                            >
                                {detail.error}
                            </div>
                        )}

                        {detail.pinError && (
                            <div
                                className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                                role="alert"
                            >
                                {detail.pinError}
                            </div>
                        )}

                        {detail.pinnedNotice && (
                            <div
                                className="rounded-[var(--radius-control)] border border-border bg-muted/40 p-3 text-[13px]"
                                role="status"
                            >
                                {detail.pinnedNotice}
                            </div>
                        )}

                        {detail.generationError && (
                            <div
                                className="rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                                role="alert"
                            >
                                {detail.generationError}
                            </div>
                        )}

                        {generation && (
                            <div
                                className={`rounded-[var(--radius-control)] border p-3 text-[13px] ${
                                    generation.status === "failed"
                                        ? "border-destructive/30 bg-destructive/10 text-destructive"
                                        : "border-border bg-muted/40 text-foreground"
                                }`}
                                role={generation.status === "failed" ? "alert" : "status"}
                            >
                                <p>{copy.generation.statuses[generation.status]}</p>
                                {generation.status === "failed" && (
                                    <p className="mt-1 text-[12px]">
                                        {workspaceErrorMessage(generation.errorCode)}
                                    </p>
                                )}
                            </div>
                        )}
                    </header>

                    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
                        <div className="min-w-0">
                            <WorkspaceReportView
                                checklist={detail.checklistDraft}
                                evidenceApi={client}
                                isHistoryRevision={detail.isHistoryRevision}
                                kind={workspace.kind}
                                loadingRevision={detail.loadingRevision}
                                onSelectRevision={(rev) => void detail.selectRevision(rev)}
                                revision={detail.displayedRevision}
                                revisionError={detail.revisionError}
                                revisions={workspace.revisions}
                                selectedRevisionNumber={detail.selectedRevisionNumber}
                            />
                        </div>

                        <aside className="flex min-w-0 flex-col gap-5">
                            <WorkspaceBindingsPanel
                                bindings={detail.bindingsDraft}
                                candidates={detail.candidates}
                                dirty={detail.bindingsDirty}
                                errorMessage={detail.bindingsError}
                                onAdd={detail.addBinding}
                                onRemove={detail.removeBinding}
                                onSave={() => void detail.saveBindings()}
                                onSearch={(q) => void detail.searchCandidates(q)}
                                onTogglePrimary={detail.togglePrimaryBinding}
                                saving={detail.savingBindings}
                                searching={detail.searchingCandidates}
                                statusMessage={detail.bindingsStatus}
                            />

                            <WorkspaceInteractionPanel
                                checklist={detail.checklistDraft}
                                dirty={detail.interactionDirty}
                                errorMessage={detail.interactionError}
                                notes={detail.notesDraft}
                                onAddChecklist={detail.addChecklist}
                                onChangeNotes={detail.updateNotes}
                                onRemoveChecklist={detail.removeChecklist}
                                onSave={() => void detail.saveInteractionState()}
                                onToggleChecklist={detail.toggleChecklist}
                                saving={detail.savingInteraction}
                                statusMessage={detail.interactionStatus}
                            />
                        </aside>
                    </div>

                    <Dialog
                        onOpenChange={(open) => {
                            setEditOpen(open);
                            if (!open) detail.resetMetadataDraft();
                        }}
                        open={editOpen}
                    >
                        <DialogContent className="max-h-[85vh] overflow-y-auto">
                            <DialogHeader>
                                <DialogTitle>{copy.form.editTitle}</DialogTitle>
                            </DialogHeader>
                            <form
                                className="space-y-4"
                                onSubmit={(event) => void handleSaveMetadata(event)}
                            >
                                <div className="space-y-1.5">
                                    <label
                                        className="block text-[13px] font-medium"
                                        htmlFor="ws-edit-title"
                                    >
                                        {copy.form.titleLabel}
                                    </label>
                                    <Input
                                        id="ws-edit-title"
                                        maxLength={workspaceLimits.maxTitleLength}
                                        onChange={(event) => detail.setTitleDraft(event.target.value)}
                                        placeholder={copy.form.titlePlaceholder}
                                        value={detail.titleDraft}
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <label
                                        className="block text-[13px] font-medium"
                                        htmlFor="ws-edit-desc"
                                    >
                                        {copy.form.descriptionLabel}
                                    </label>
                                    <Textarea
                                        id="ws-edit-desc"
                                        maxLength={workspaceLimits.maxDescriptionLength}
                                        onChange={(event) =>
                                            detail.setDescriptionDraft(event.target.value)
                                        }
                                        placeholder={copy.form.descriptionPlaceholder}
                                        rows={3}
                                        value={detail.descriptionDraft}
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <span className="block text-[13px] font-medium">
                                        {copy.form.kindLabel}
                                    </span>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {KIND_OPTIONS.map((option) => (
                                            <button
                                                className={`rounded-[var(--radius-control)] border p-2.5 text-left transition-colors ${
                                                    detail.kindDraft === option
                                                        ? "border-primary bg-primary/5"
                                                        : "border-border hover:bg-muted/40"
                                                }`}
                                                key={option}
                                                onClick={() => detail.setKindDraft(option)}
                                                type="button"
                                            >
                                                <div className="text-[13px] font-medium">
                                                    {workspaceKindLabel(option)}
                                                </div>
                                                <div className="mt-0.5 text-[12px] text-muted-foreground">
                                                    {copy.kindDescriptions[option]}
                                                </div>
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <WorkspaceRefreshPolicyFields
                                    disabled={detail.savingMeta}
                                    draft={detail.refreshPolicyDraft}
                                    idPrefix="ws-edit"
                                    onChange={detail.setRefreshPolicyDraft}
                                />

                                {detail.metaError && (
                                    <p className="text-[12px] text-destructive" role="alert">
                                        {detail.metaError}
                                    </p>
                                )}

                                <DialogFooter>
                                    <Button
                                        onClick={() => {
                                            detail.resetMetadataDraft();
                                            setEditOpen(false);
                                        }}
                                        type="button"
                                        variant="outline"
                                    >
                                        {copy.form.cancel}
                                    </Button>
                                    <Button disabled={detail.savingMeta} type="submit">
                                        {detail.savingMeta
                                            ? copy.form.submitting
                                            : copy.form.submitSave}
                                    </Button>
                                </DialogFooter>
                            </form>
                        </DialogContent>
                    </Dialog>

                    <AlertDialog onOpenChange={setDeleteOpen} open={deleteOpen}>
                        <AlertDialogContent>
                            <AlertDialogHeader>
                                <AlertDialogTitle>{copy.detail.delete}</AlertDialogTitle>
                                <AlertDialogDescription>
                                    {copy.list.deleteConfirm(workspace.title)}
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>{copy.form.cancel}</AlertDialogCancel>
                                <AlertDialogAction onClick={() => void handleDelete()}>
                                    {copy.detail.delete}
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                </>
            ) : null}
        </div>
    );
}
