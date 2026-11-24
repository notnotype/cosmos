import type { MediaPolicyFormValues } from "@/features/automation/model/media-policy";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

type Props = {
    planId: string;
    planName: string;
    form: MediaPolicyFormValues;
    onFormChange: (update: (current: MediaPolicyFormValues) => MediaPolicyFormValues) => void;
    error: string | null;
    onSubmit: () => void;
    onCancel: () => void;
};

/**
 * 计划级媒体策略表单（ADR-0014）：只影响之后入队的采集，已保存媒体不被改写。
 * 字段顺序跟随计划行展开，所以与列表分开存放。
 */
export function MediaPolicyForm({ planId, planName, form, onFormChange, error, onSubmit, onCancel }: Props) {
    return (
                                                <form
                                                    aria-label={`媒体策略 ${planName}`}
                                                    className="flex flex-col gap-2 rounded-[var(--radius-control)] border bg-muted/30 p-3"
                                                    onSubmit={(event) => {
                                                        event.preventDefault();
                                                        void onSubmit();
                                                    }}
                                                >
                                                    <p className="text-xs text-muted-foreground">
                                                        只影响之后的采集；已保存的媒体不会被改写或删除。上限只能比全局默认更小。
                                                    </p>
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <label
                                                            htmlFor={`media-policy-images-${planId}`}
                                                            className="text-sm"
                                                        >
                                                            图片
                                                        </label>
                                                        <select
                                                            id={`media-policy-images-${planId}`}
                                                            value={form.images}
                                                            className="rounded-sm border bg-card px-2 py-1 text-sm"
                                                            onChange={(event) => {
                                                                onFormChange((current) => ({
                                                                    ...current,
                                                                    images: event.target.value as MediaPolicyFormValues["images"],
                                                                }));
                                                            }}
                                                        >
                                                            <option value="download">下载并保存</option>
                                                            <option value="metadata_only">仅记录元数据</option>
                                                        </select>
                                                        <label
                                                            htmlFor={`media-policy-max-file-${planId}`}
                                                            className="text-sm"
                                                        >
                                                            单文件上限（MB）
                                                        </label>
                                                        <Input
                                                            id={`media-policy-max-file-${planId}`}
                                                            value={form.maxFileMb}
                                                            placeholder="10"
                                                            className="w-24"
                                                            onChange={(event) => {
                                                                onFormChange((current) => ({
                                                                    ...current,
                                                                    maxFileMb: event.target.value,
                                                                }));
                                                            }}
                                                        />
                                                        <label
                                                            htmlFor={`media-policy-max-run-${planId}`}
                                                            className="text-sm"
                                                        >
                                                            单次上限（MB）
                                                        </label>
                                                        <Input
                                                            id={`media-policy-max-run-${planId}`}
                                                            value={form.maxRunMb}
                                                            placeholder="50"
                                                            className="w-24"
                                                            onChange={(event) => {
                                                                onFormChange((current) => ({
                                                                    ...current,
                                                                    maxRunMb: event.target.value,
                                                                }));
                                                            }}
                                                        />
                                                        <label
                                                            htmlFor={`media-policy-retry-${planId}`}
                                                            className="text-sm"
                                                        >
                                                            失败重试次数
                                                        </label>
                                                        <Input
                                                            id={`media-policy-retry-${planId}`}
                                                            value={form.retryMaxAttempts}
                                                            placeholder="3"
                                                            className="w-20"
                                                            onChange={(event) => {
                                                                onFormChange((current) => ({
                                                                    ...current,
                                                                    retryMaxAttempts: event.target.value,
                                                                }));
                                                            }}
                                                        />
                                                        <label
                                                            htmlFor={`media-policy-retention-${planId}`}
                                                            className="text-sm"
                                                        >
                                                            保留天数
                                                        </label>
                                                        <Input
                                                            id={`media-policy-retention-${planId}`}
                                                            value={form.retentionDays}
                                                            placeholder="永久"
                                                            className="w-20"
                                                            onChange={(event) => {
                                                                onFormChange((current) => ({
                                                                    ...current,
                                                                    retentionDays: event.target.value,
                                                                }));
                                                            }}
                                                        />
                                                    </div>
                                                    {error && (
                                                        <p
                                                            role="alert"
                                                            data-media-policy-error="true"
                                                            className="text-xs text-destructive"
                                                        >
                                                            {error}
                                                        </p>
                                                    )}
                                                    <div className="flex items-center gap-2">
                                                        <Button type="submit" size="sm" variant="outline">
                                                            保存媒体策略
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => onCancel()}
                                                        >
                                                            取消
                                                        </Button>
                                                    </div>
                                                </form>
    );
}
