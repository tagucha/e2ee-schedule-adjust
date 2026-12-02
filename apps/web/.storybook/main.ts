import type { StorybookConfig } from "@storybook/react-vite"

const config: StorybookConfig = {
  core: { disableTelemetry: true },
  stories: ["../src/components/**/*.stories.tsx", "../src/pages/**/*.stories.tsx"],
  env: config => ({ ...config, VITE_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" }),
  framework: "@storybook/react-vite",
  addons: ["@storybook/addon-a11y", "@storybook/addon-vitest"],
}
export default config
