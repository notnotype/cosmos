import type { MediaCleanupReport } from "@cosmos/contracts";

import { Button } from "@/shared/ui/button";
import { formatBytes } from "@/features/automation/view/collection-plan-list/format";

type Props = {
    onPreviewMediaCleanup?: () => Promise<MediaCleanupReport>;
    onConfirmMediaCleanup?: () => Promise<MediaCleanupReport>;
    busy: boolean;
    preview: MediaCleanupReport | null;
    result: MediaCleanupReport | null;
    error: string | null;
    onPreview: () => Promise<void>;
    onConfirm: () => Promise<void>;
};

/** 保留期清理入口（ADR-0015 决策 7）：先预览，确认后才删除字节。 */
export function MediaCleanupSection({
    onPreviewMediaCleanup,
    onConfirmMediaCleanup,
    busy,
    preview,
    result,
    error,
    onPreview,
    onConfirm,
}: Props) {
    const cleanupBusy = busy;
    const cleanupPreview = preview;
    const cleanupResult = result;
    const cleanupError = error;
    const previewCleanup = onPreview;
    const confirmCleanup = onConfirm;
    return (
                <div
                    className="flex flex-col gap-2 rounded-[var(--radius-control)] border border-dashed p-3"
                    data-media-cleanup="true"
                >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="max-w-xl text-xs text-muted-foreground">
                            按计划保留期清理过期媒体：先预览，确认后才会删除字节；条目、元数据与原文外链保留。
                        </p>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={cleanupBusy || !onPreviewMediaCleanup}
                            onClick={() => void previewCleanup()}
                        >
                            预览过期媒体
                        </Button>
                    </div>
                    {cleanupPreview && (
                        <div
                            className="flex flex-col gap-1 text-xs"
                            data-media-cleanup-preview="true"
                        >
                            <span>
                                可清理 {cleanupPreview.candidateCount} 项，约
                                {" "}{formatBytes(cleanupPreview.candidateBytes)}
                                {cleanupPreview.sharedKeyCount > 0
                                    && `（其中 ${cleanupPreview.sharedKeyCount} 项字节与其它条目共用，只解除引用）`}
                            </span>
                            {cleanupPreview.samples.slice(0, 5).map((sample) => (
                                <span key={sample.assetId} className="truncate text-muted-foreground">
                                    {sample.title ?? sample.assetId}
                                    {" · "}
                                    {sample.sourceName ?? sample.sourceId ?? "未知来源"}
                                    {" · "}
                                    {formatBytes(sample.byteSize ?? 0)}
                                </span>
                            ))}
                            {cleanupPreview.candidateCount > 0 && onConfirmMediaCleanup && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="w-fit"
                                    disabled={cleanupBusy}
                                    onClick={() => void confirmCleanup()}
                                >
                                    确认清理 {cleanupPreview.candidateCount} 项
                                </Button>
                            )}
                        </div>
                    )}
                    {cleanupResult && (
                        <p className="text-xs" data-media-cleanup-result="true">
                            已清理 {cleanupResult.cleanedCount} 项，释放 {formatBytes(cleanupResult.cleanedBytes)}；
                            条目与原文外链保留。
                        </p>
                    )}
                    {cleanupError && (
                        <p role="alert" className="text-xs text-destructive">{cleanupError}</p>
                    )}
                </div>
    );
}
