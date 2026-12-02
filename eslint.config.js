import { builtinModules } from "node:module"
import tseslint from "typescript-eslint"
import hooks from "eslint-plugin-react-hooks"
import storybook from "eslint-plugin-storybook"

const node = "node:*"
const noble = "@noble/*"
const browserImports = (...patterns) => ["error", { paths: builtinModules.filter(name => !name.startsWith("node:")), patterns: [node, ...patterns] }]
const japanese = "[　-鿿＀-￯]"
const restrict = (...group) => ["error", { patterns: group }]
export default [
  { ignores: ["legacy_schedule_adjust/**", "**/dist/**", "**/dist-e2e/**", "**/storybook-static/**", "apps/worker/migrations/**", "e2e/test-results/**", "e2e/playwright-report/**", "**/.wrangler/**", ".orca/**"] },
  ...tseslint.configs.recommendedTypeChecked.map(config => ({ ...config, files: ["**/*.ts", "**/*.tsx"] })),
  ...storybook.configs["flat/recommended"],
  { files: ["**/*.ts", "**/*.tsx"], languageOptions: { parserOptions: { projectService: true } } },
  { rules: { "no-console": "error", "no-restricted-imports": restrict(noble) } },
  { files: ["packages/shared/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"], rules: { "no-restricted-imports": browserImports(noble), "no-restricted-globals": ["error", "Buffer"] } },
  { files: ["packages/crypto/**/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts}"], rules: { "no-restricted-imports": browserImports(noble), "no-restricted-globals": ["error", "Buffer"] } },
  { files: ["packages/crypto/src/primitives/**"], rules: { "no-restricted-imports": browserImports() } },
  { files: ["apps/web/src/**/*.tsx", "apps/web/src/**/*.ts"], ...hooks.configs.flat.recommended },
  {
    files: ["apps/web/src/**/*.tsx", "apps/web/src/**/*.ts"],
    ignores: ["apps/web/src/copy/**", "**/*.stories.tsx", "**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `Literal[value=/${japanese}/u], JSXText[value=/${japanese}/u], TemplateElement[value.raw=/${japanese}/u]`, message: "Move UI text into copy/." },
      ],
    },
  },
  { files: ["apps/worker/src/index.ts"], rules: { "no-console": ["error", { allow: ["error"] }] } },
]
