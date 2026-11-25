import { z } from "zod";

import type {
    SourceConfigProbeResult,
    SourceDefinitionManifest,
} from "@cosmos/api-views";

export const sourceFormSchema = z.object({
    name: z.string().trim().min(1, "请填写来源名称。").max(200, "来源名称不能超过 200 字符。"),
    scheduleIntervalMinutes: z.union([
        z.literal(""),
        z.coerce.number()
            .int("定时抓取间隔必须是整数分钟。")
            .min(1, "定时抓取间隔至少 1 分钟。")
            .max(44_640, "定时抓取间隔不能超过 31 天。"),
    ]),
    /** 空串表示不绑定连接（未认证来源）。连接归计划（ADR-0023 决策 2）。 */
    connectionId: z.string(),
    /**
     * 目标配置字段值，键与所选来源定义 JSON Schema 的属性名一一对应，值统一为字符串
     * （数字与枚举在提交时按字段类型转换）。切换来源定义时整组重置。
     */
    config: z.record(z.string(), z.string()),
});

export type SourceFormValues = z.input<typeof sourceFormSchema>;

/**
 * 新建来源的起手值：默认来源是 RSS，所以给它的必填字段一个可编辑的起始值。
 * 首页与自动化页共用同一份，避免两处新建表单的默认值分叉。
 */
export const SOURCE_FORM_DEFAULTS: SourceFormValues = {
    name: "Cosmos RSS",
    scheduleIntervalMinutes: "30",
    connectionId: "",
    config: {feedUrl: "https://example.com/feed.xml"},
};

export type ProbeState =
    | {status: "idle"}
    | {status: "running"}
    | {status: "succeeded"; result: SourceConfigProbeResult}
    | {status: "failed"; message: string}
    | {status: "timeout"};

export type SourceDefinitionState =
    | {status: "loading"}
    | {status: "ready"; manifests: readonly SourceDefinitionManifest[]}
    | {status: "error"; message: string};


export type ManifestField = {
    name: string;
    kind: "text" | "number" | "select";
    required: boolean;
    options: readonly string[];
    minimum: number | null;
    maximum: number | null;
};

/**
 * 从来源定义的描述性 JSON Schema 读出表单字段：`enum` → 选择框、`integer`/`number` →
 * 数字、`string` → 文本。三种以外不渲染，也不猜类型——Bilibili 的 `mode` 只有 `enum`
 * 没有 `type`，按类型白名单过滤会把它整条丢掉，必填的采集模式就再也选不出来。
 *
 * 传了 `operationId` 就用该操作的 `configurationSchema`；它为 `null` 表示沿用定义级声明，
 * 定义级也为 `null` 时不渲染任何字段（EXT-006：同一个定义的 search 与 fetch 配置不同）。
 */
export function readManifestFields(
    manifest: SourceDefinitionManifest,
    operationId?: string,
): ManifestField[] {
    const operationSchema = operationId === undefined
        ? null
        : manifest.operations.find((item) => item.operationId === operationId)
            ?.configurationSchema?.schema ?? null;
    const schema = operationSchema ?? manifest.configurationSchema.schema;
    const properties = schema?.properties;
    if (!properties || typeof properties !== "object") {
        return [];
    }
    const required = Array.isArray(schema?.required)
        ? schema.required.filter((item): item is string => typeof item === "string")
        : [];
    const fields: ManifestField[] = [];
    for (const [name, raw] of Object.entries(properties)) {
        if (!raw || typeof raw !== "object") {
            continue;
        }
        const property = raw as {type?: unknown; enum?: unknown; minimum?: unknown; maximum?: unknown};
        const options = Array.isArray(property.enum)
            ? property.enum.filter((item): item is string => typeof item === "string")
            : [];
        const kind = options.length > 0
            ? "select"
            : property.type === "integer" || property.type === "number"
            ? "number"
            : property.type === "string"
            ? "text"
            : null;
        if (!kind) {
            continue;
        }
        fields.push({
            name,
            kind,
            required: required.includes(name),
            options,
            minimum: typeof property.minimum === "number" ? property.minimum : null,
            maximum: typeof property.maximum === "number" ? property.maximum : null,
        });
    }
    return fields;
}

/**
 * 客户端能自行判断的字段校验（必填、整数、范围、枚举取值）。返回「字段名 → 消息」。
 * 这里不复制服务端的条件规则：JSON Schema 表达不了跨字段与跨连接的条件（例如
 * 「feed 需要一条带 OpenCLI profile 的连接」），硬猜会在合法输入上误报。
 */
export function validateManifestFields(
    fields: readonly ManifestField[],
    values: Readonly<Record<string, string>>,
): Record<string, string> {
    const errors: Record<string, string> = {};
    for (const field of fields) {
        const raw = (values[field.name] ?? "").trim();
        const label = fieldPresentation[field.name]?.label ?? field.name;
        if (raw === "") {
            if (field.required) {
                errors[field.name] = `请填写${label}。`;
            }
            continue;
        }
        if (field.kind === "select" && !field.options.includes(raw)) {
            errors[field.name] = `${label}只能是：${field.options.join(" / ")}。`;
            continue;
        }
        if (field.kind === "number") {
            if (!/^-?\d+$/u.test(raw)) {
                errors[field.name] = `${label}必须是整数。`;
                continue;
            }
            const value = Number(raw);
            if (field.minimum !== null && value < field.minimum) {
                errors[field.name] = `${label}不能小于 ${field.minimum}。`;
                continue;
            }
            if (field.maximum !== null && value > field.maximum) {
                errors[field.name] = `${label}不能大于 ${field.maximum}。`;
            }
        }
    }
    return errors;
}

/** 按字段类型把表单里的字符串转成 config 值；空值不写进 config。 */
export function toConfigFromFields(
    fields: readonly ManifestField[],
    values: Readonly<Record<string, string>>,
): Record<string, unknown> {
    const config: Record<string, unknown> = {};
    for (const field of fields) {
        const raw = (values[field.name] ?? "").trim();
        if (raw === "") {
            continue;
        }
        config[field.name] = field.kind === "number" ? Number(raw) : raw;
    }
    return config;
}

/**
 * 已知字段的展示文案；未知字段回退到属性名。`optionLabels` 只影响枚举的显示值，
 * 提交的仍是 manifest 声明的原值。
 */
export const fieldPresentation: Record<string, {
    label: string;
    type?: string;
    placeholder?: string;
    description?: string;
    optionLabels?: Record<string, string>;
}> = {
    feedUrl: {
        label: "Feed URL",
        type: "url",
        placeholder: "https://example.com/feed.xml",
    },
    mode: {
        label: "采集模式",
        optionLabels: {hot: "热门", feed: "动态"},
    },
    query: {
        label: "查询词",
        placeholder: "例如：宇宙",
    },
    limit: {
        label: "每次条数",
        type: "number",
        placeholder: "20",
    },
};

/** 操作的显示名；未登记的操作直接显示 id（纯展示文案，不进合同）。 */
export const operationPresentation: Record<string, string> = {
    fetch: "抓取",
    search: "搜索",
};
