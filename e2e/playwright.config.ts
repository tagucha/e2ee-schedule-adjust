import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { defineConfig } from "@playwright/test"

const state = process.env.SA_E2E_D1_STATE ??= mkdtempSync(join(tmpdir(), "schedule-e2e-"))

export default defineConfig({
  testDir: "./tests",
  reporter: [["html", { open: "never" }]],
  use: { baseURL: "http://localhost:8790", trace: "retain-on-failure" },
  webServer: [
    { command: "pnpm --filter @sa/turnstile-mock dev", port: 8789, reuseExistingServer: !process.env.CI },
    {
      cwd: "../apps/worker",
      env: { SA_E2E_D1_STATE: state },
      command: [
        'pnpm exec wrangler d1 migrations apply DB --local --config wrangler.e2e.jsonc --persist-to "$SA_E2E_D1_STATE"',
        'pnpm exec wrangler dev --port 8790 --config wrangler.e2e.jsonc --persist-to "$SA_E2E_D1_STATE"',
      ].join(" && "),
      port: 8790,
    },
  ],
})
