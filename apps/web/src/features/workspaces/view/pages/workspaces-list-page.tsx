"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useState } from "react";
import { workspaceLimits, type WorkspaceKind, type WorkspaceSummary } from "@cosmos/api-views";

import {
    isWorkspaceGenerationActive,
    parseRefreshPolicyDraft,
    toRefreshPolicyDraft,
    workspaceFreshnessLabel,
    workspaceKindLabel,
    workspaceRefreshScheduleLabel,
    type WorkspaceRefreshPolicyDraft,
} from "@/features/workspaces/model/workspace-helpers";
import { WorkspaceRefreshPolicyFields } from "@/features/workspaces/view/sections/workspace-refresh-policy-fields";
import { useWorkspacesList } from "@/features/workspaces/viewmodel/use-workspaces-list";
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
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { Textarea } from "@/shared/ui/textarea";

const copy = messages.workspaces;
const KIND_OPTIONS: readonly WorkspaceKind[] = ["dossier", "brief", "timeline", "learning"];
const FILTER_OPTIONS: readonly ("all" | WorkspaceKind)[] = [
    "all",
    "dossier",
    "brief",
    "timeline",
    "learning",
];

export function WorkspacesListPage() {
    const router = useRouter();
    const {
        items,
        kindFilter,
        setKindFilter,
        loading,
        error,
        creating,
        deletingId,
        reload,
        createWorkspace,
        deleteWorkspace,
    } = useWorkspacesList(client);

    const [createOpen, setCreateOpen] = useState(false);
    const [title, setTitle] = useState("");
    const [description, setDescription] = useState("");
    const [kind, setKind] = useState<WorkspaceKind>("dossier");
    const [refreshPolicyDraft, setRefreshPolicyDraft] = useState<WorkspaceRefreshPolicyDraft>(
        () => toRefreshPolicyDraft(null),
    );
    const [formError, setFormError] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<WorkspaceSummary | null>(null);

    const resetCreateForm = () => {
        setTitle("");
        setDescription("");
        setKind("dossier");
        setRefreshPolicyDraft(toRefreshPolicyDraft(null));
        setFormError(null);
    };

    const handleCreate = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmedTitle = title.trim();
        if (!trimmedTitle) {
            setFormError(copy.form.titleRequired);
            return;
        }
        const parsedPolicy = parseRefreshPolicyDraft(refreshPolicyDraft, null);
        if (!parsedPolicy.ok) {
            setFormError(parsedPolicy.error);
            return;
        }
        setFormError(null);
        const result = await createWorkspace({
            title: trimmedTitle,
            description: description.trim() || undefined,
            kind,
            ...(parsedPolicy.value !== null ? { refreshPolicy: parsedPolicy.value } : {}),
        });
        if (!result.ok) {
            setFormError(result.error);
            return;
        }
        setCreateOpen(false);
        resetCreateForm();
        router.push(`/workspaces/${encodeURIComponent(result.workspace.id)}`);
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget) return;
        const ok = await deleteWorkspace(deleteTarget.id);
        if (ok) {
            setDeleteTarget(null);
        }
    };

    return (
        <div className="flex w-full flex-col gap-4">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                    <h1 className="text-[16px] font-semibold">{copy.title}</h1>
                    <p className="text-[13px] text-muted-foreground">{copy.description}</p>
                </div>
                <Button
                    onClick={() => {
                        resetCreateForm();
                        setCreateOpen(true);
                    }}
                    size="sm"
                    type="button"
                >
                    <Plus data-icon="inline-start" />
                    {copy.list.create}
                </Button>
            </header>

            <Tabs
                aria-label={copy.list.filterLabel}
                onValueChange={(value) => setKindFilter(value as "all" | WorkspaceKind)}
                value={kindFilter}
            >
                <TabsList>
                    {FILTER_OPTIONS.map((option) => (
                        <TabsTrigger key={option} value={option}>
                            {workspaceKindLabel(option)}
                        </TabsTrigger>
                    ))}
                </TabsList>
            </Tabs>

            {error && (
                <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-destructive/30 bg-destructive/10 p-3 text-[13px] text-destructive"
                    role="alert"
                >
                    <span>{error}</span>
                    <Button onClick={() => void reload()} size="xs" type="button" variant="outline">
                        {copy.list.retry}
                    </Button>
                </div>
            )}

            {loading && items.length === 0 ? (
                <p className="text-[13px] text-muted-foreground" role="status">
                    {copy.list.loading}
                </p>
            ) : items.length === 0 ? (
                <div className="rounded-[var(--radius-card)] border border-dashed border-border px-4 py-10 text-center">
                    <p className="text-[13px] text-muted-foreground">
                        {kindFilter === "all" ? copy.list.empty : copy.list.emptyFiltered}
                    </p>
                </div>
            ) : (
                <ul className="grid gap-3 md:grid-cols-2">
                    {items.map((item) => {
                        const running = isWorkspaceGenerationActive(item.activeGeneration);
                        return (
                            <li
                                className="flex flex-col justify-between gap-3 rounded-[var(--radius-card)] border border-border bg-card p-4"
                                key={item.id}
                            >
                                <div className="space-y-2">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <Badge variant="secondary">
                                            {workspaceKindLabel(item.kind)}
                                        </Badge>
                                        <Badge variant="outline">
                                            {workspaceFreshnessLabel(item.freshness)}
                                        </Badge>
                                        {running && (
                                            <Badge variant="default">
                                                {copy.list.runningBadge}
                                            </Badge>
                                        )}
                                        {workspaceRefreshScheduleLabel(item.refreshPolicy) && (
                                            <Badge variant="outline">
                                                {workspaceRefreshScheduleLabel(item.refreshPolicy)}
                                            </Badge>
                                        )}
                                    </div>
                                    <Link
                                        className="block text-[15px] font-medium hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                                        href={`/workspaces/${encodeURIComponent(item.id)}`}
                                    >
                                        {item.title}
                                    </Link>
                                    {item.description && (
                                        <p className="line-clamp-2 text-[13px] leading-5 text-muted-foreground">
                                            {item.description}
                                        </p>
                                    )}
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[12px] text-muted-foreground">
                                    <div className="flex flex-wrap items-center gap-3">
                                        <span>{copy.list.bindingCount(item.bindingCount)}</span>
                                        <span>
                                            {item.latestRevision
                                                ? copy.list.versionLabel(item.latestRevision.revision)
                                                : copy.list.noVersion}
                                        </span>
                                    </div>
                                    <Button
                                        disabled={deletingId === item.id}
                                        onClick={() => setDeleteTarget(item)}
                                        size="xs"
                                        type="button"
                                        variant="ghost"
                                    >
                                        {deletingId === item.id
                                            ? copy.list.deleting
                                            : copy.list.delete}
                                    </Button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}

            <Dialog
                onOpenChange={(open) => {
                    setCreateOpen(open);
                    if (!open) resetCreateForm();
                }}
                open={createOpen}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{copy.form.createTitle}</DialogTitle>
                    </DialogHeader>
                    <form className="space-y-4" onSubmit={(event) => void handleCreate(event)}>
                        <div className="space-y-1.5">
                            <label className="block text-[13px] font-medium" htmlFor="ws-create-title">
                                {copy.form.titleLabel}
                            </label>
                            <Input
                                id="ws-create-title"
                                maxLength={workspaceLimits.maxTitleLength}
                                onChange={(event) => setTitle(event.target.value)}
                                placeholder={copy.form.titlePlaceholder}
                                value={title}
                            />
                        </div>

                        <div className="space-y-1.5">
                            <label className="block text-[13px] font-medium" htmlFor="ws-create-desc">
                                {copy.form.descriptionLabel}
                            </label>
                            <Textarea
                                id="ws-create-desc"
                                maxLength={workspaceLimits.maxDescriptionLength}
                                onChange={(event) => setDescription(event.target.value)}
                                placeholder={copy.form.descriptionPlaceholder}
                                rows={3}
                                value={description}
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
                                            kind === option
                                                ? "border-primary bg-primary/5"
                                                : "border-border hover:bg-muted/40"
                                        }`}
                                        key={option}
                                        onClick={() => setKind(option)}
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
                            disabled={creating}
                            draft={refreshPolicyDraft}
                            idPrefix="ws-create"
                            onChange={setRefreshPolicyDraft}
                        />

                        {formError && (
                            <p className="text-[12px] text-destructive" role="alert">
                                {formError}
                            </p>
                        )}

                        <DialogFooter>
                            <Button
                                onClick={() => setCreateOpen(false)}
                                type="button"
                                variant="outline"
                            >
                                {copy.form.cancel}
                            </Button>
                            <Button disabled={creating} type="submit">
                                {creating ? copy.form.submitting : copy.form.submitCreate}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            <AlertDialog
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null);
                }}
                open={deleteTarget !== null}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{copy.list.delete}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {deleteTarget ? copy.list.deleteConfirm(deleteTarget.title) : ""}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{copy.form.cancel}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void handleConfirmDelete()}>
                            {copy.list.delete}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}
