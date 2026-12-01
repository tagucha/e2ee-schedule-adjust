import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "./tests",
  reporter: [["html", { open: "never" }]],
  use: { baseURL: "http://localhost:8790", trace: "retain-on-failure" },
  webServer: [
    { command: "pnpm --filter @sa/turnstile-mock dev", port: 8789, reuseExistingServer: !process.env.CI },
    {
      cwd: "../apps/worker",
      command: [
        'state="$(mktemp -d)"',
        'pnpm exec wrangler d1 migrations apply DB --local --config wrangler.e2e.jsonc --persist-to "$state"',
        'pnpm exec wrangler dev --port 8790 --config wrangler.e2e.jsonc --persist-to "$state"',
      ].join(" && "),
      port: 8790,
    },
  ],
})
