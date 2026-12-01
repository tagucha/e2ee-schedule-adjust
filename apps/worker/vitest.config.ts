import { defineConfig } from "vitest/config"
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers"

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.test.jsonc" } })],
        test: {
          name: "integration",
          globalSetup: ["./test/static-assets.setup.ts"],
          include: ["test/**/*.test.ts"],
          provide: { migrations: await readD1Migrations("./migrations") },
          fileParallelism: false,
        },
      },
    ],
  },
})
