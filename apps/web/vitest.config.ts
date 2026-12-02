import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vitest/config"
import { storybookTest } from "@storybook/addon-vitest/vitest-plugin"
import { playwright } from "@vitest/browser-playwright"
import react from "@vitejs/plugin-react"

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"], exclude: ["src/storybook/layout.test.ts"] } },
      {
        plugins: [tailwindcss()],
        test: {
          name: "layout",
          include: ["src/storybook/layout.test.ts"],
          browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: "chromium" }] },
        },
      },
      {
        plugins: [react(), tailwindcss(), storybookTest()],
        optimizeDeps: { include: ["@sa/crypto > @noble/curves/utils.js"] },
        test: {
          name: "storybook",
          browser: { enabled: true, headless: true, provider: playwright(), instances: [[320, 800], [768, 900], [1280, 900]].map(([width, height]) => ({
            browser: "chromium",
            name: `storybook-${width}`,
            provide: { storyViewport: { width, height } },
          })) },
        },
      },
    ],
  },
})
