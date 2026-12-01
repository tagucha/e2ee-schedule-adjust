import type { StorybookConfig } from "@storybook/react-vite"

const config: StorybookConfig = {
  core: { disableTelemetry: true },
  stories: ["../src/components/**/*.stories.tsx"],
  framework: "@storybook/react-vite",
  addons: ["@storybook/addon-a11y", "@storybook/addon-vitest"],
}
export default config
