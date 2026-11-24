import {
    createContext,
    createElement,
    useContext,
    useEffect,
    useState,
    type ComponentProps,
    type ComponentType,
    type ReactNode,
} from "react";

import type { IconActionTooltipProps } from "@/features/automation/view/collection-plan-list/icon-action-tooltip";
import { Button } from "@/shared/ui/button";

export const IconActionTooltipContext = createContext<ComponentType<IconActionTooltipProps> | null>(null);

export function useIconActionTooltip(): ComponentType<IconActionTooltipProps> | null {
    const [TooltipLayer, setTooltipLayer] = useState<ComponentType<IconActionTooltipProps> | null>(null);

    useEffect(() => {
        let cancelled = false;
        const load = (): void => {
            void import("@/features/automation/view/collection-plan-list/icon-action-tooltip").then((module) => {
                if (!cancelled) setTooltipLayer(() => module.IconActionTooltip);
            });
        };
        if (document.readyState === "complete") {
            load();
            return () => {
                cancelled = true;
            };
        }
        window.addEventListener("load", load, { once: true });
        return () => {
            cancelled = true;
            window.removeEventListener("load", load);
        };
    }, []);

    return TooltipLayer;
}

/**
 * 图标按钮的文字提示（Task 37 切片 3）。计划行的动作按钮只有图标，鼠标用户看不出
 * 每个按钮做什么；`sr-only` 只对屏幕阅读器可见，帮不到他们。
 *
 * `label` 同时喂给两处：按钮内的 `sr-only`（读屏用户的可访问名）与 tooltip 文案
 * （鼠标用户）。**只写一份**——两份措辞迟早漂移，而 e2e 是按可访问名定位按钮的
 * （`getByRole("button", { name: "启用 X" })`），提示若自成一套，读屏用户与鼠标用户
 * 看到的就不是同一个动作名。
 *
 * 按 `tooltip.tsx` 的硬约束，提示只承载说明、不承载操作：按钮本身仍是唯一动作入口。
 */
export function IconAction({
    label,
    children,
    ...buttonProps
}: { label: string; children: ReactNode } & ComponentProps<typeof Button>) {
    const TooltipLayer = useContext(IconActionTooltipContext);
    const button = (
        <Button {...buttonProps}>
            {children}
            <span className="sr-only">{label}</span>
        </Button>
    );

    // 提示层未就位：按钮照常渲染、照常可点，只是少一个鼠标提示。
    if (TooltipLayer === null) {
        return button;
    }
    // 用 `createElement` 而不是 JSX：`TooltipLayer` 是从 context 取到的组件类型，
    // 写成 JSX 会被 React Compiler 的 `react-hooks/static-components` 判成「渲染期创建组件」。
    // 它其实是模块级稳定引用（`import()` 的产物），只是编译器看不出这一点。
    return createElement(TooltipLayer, { label, button });
}
