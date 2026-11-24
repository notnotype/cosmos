import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * MVVM 层边界（proposal `repo-layout-restructure-v1` §4 与 hazards §2）。
 *
 * 这里只表达「某层整体不许引某个模块」；跨域深引用、页文件行数与清零目录由
 * `scripts/ci/check-web-layers.ts` 检查（ESLint 的 matcher 表达不了同域例外）。
 */
const rules = (options) => ["error", options];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    /**
     * `view/pages/**` 是路由组合根（原 `app/**\/page.tsx` 的正文）：它负责把客户端与
     * 域 hook 接起来，因此允许持有客户端单例；其余 View 组件必须由上层注入。
     */
    files: ["src/features/*/view/**/*.{ts,tsx}"],
    ignores: ["src/features/*/view/pages/**"],
    rules: {
      "no-restricted-imports": rules({
        paths: [{
          name: "@/shared/model/client",
          importNames: ["client"],
          message: "View 不得引用 HTTP 客户端单例；取数放在 features/<域>/model 或 viewmodel。",
        }],
      }),
    },
  },
  {
    files: ["src/features/*/viewmodel/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": rules({
        patterns: [{
          group: ["@/features/*/view/**"],
          message: "ViewModel 不得引用 View；由 View 调用 ViewModel。",
        }],
      }),
    },
  },
  {
    files: ["src/features/*/model/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": rules({
        patterns: [{
          group: ["react", "react-dom", "react/*", "react-dom/*", "@/features/*/view/**", "@/features/*/viewmodel/**"],
          message: "Model 层不得引入 React 或上层模块；只做取数与数据转换。",
        }],
      }),
    },
  },
]);

export default eslintConfig;
