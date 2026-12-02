import { expect, inject, test } from "vitest"

test("API §2.3 Vite publishes the static asset security headers", () => {
  const entries = inject("staticHeaders").trim().split("\n")
  expect(entries.shift()).toBe("/*")
  expect(entries.map(line => line.trim())).toEqual([
    "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    "Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "Referrer-Policy: no-referrer",
    "X-Content-Type-Options: nosniff",
    "Cross-Origin-Opener-Policy: same-origin",
    "Permissions-Policy: camera=(), microphone=(), geolocation=()",
  ])
})

test("production assets exclude Cloudflare Turnstile test keys", () => {
  expect(inject("assetsWithTestKeys")).toEqual([])
})
