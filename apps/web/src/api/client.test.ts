import { expect, test, vi } from "vitest"
import { deriveOrganizer, randomSeed } from "@sa/crypto"
import { createClient } from "./client"

test("暗号仕様 §9.4 refreshes request signatures exactly once without changing payload", async () => {
  const organizer = await deriveOrganizer(randomSeed())
  const fetcher = vi.fn<typeof fetch>().mockImplementation(() => Promise.resolve(Response.json({ error: {
    code: "auth_expired", serverTime: 600,
  } }, { status: 401 })))
  const client = createClient(fetcher, () => 1000)
  expect(await client.w5(organizer.scheduleId, "token", organizer.signingKey)).toEqual({ ok: false, status: 401, code: "auth_expired" })
  expect(fetcher).toHaveBeenCalledTimes(2)
  const [first, second] = fetcher.mock.calls.map(([, init]) => init)
  expect(new Headers(first?.headers).get("X-Auth-Timestamp")).toBe("1")
  expect(new Headers(second?.headers).get("X-Auth-Timestamp")).toBe("600")
  expect(new Headers(second?.headers).get("X-Auth-Signature")).not.toBe(new Headers(first?.headers).get("X-Auth-Signature"))
  expect(first?.body).toBe(second?.body)
})

test.each(["already_exists", "form_version_mismatch", "schedule_locked", "response_limit_reached"])("preserves 409 %s", async code => {
  const client = createClient(() => Promise.resolve(Response.json({ error: { code } }, { status: 409 })))
  expect(await client.r1("id")).toEqual({ ok: false, status: 409, code })
})

test("暗号仕様 §9.4 reuses the clock correction for later signed requests", async () => {
  const organizer = await deriveOrganizer(randomSeed())
  let now = 1000
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: { code: "auth_expired", serverTime: 600 } }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({}))
  const client = createClient(fetcher, () => now)
  expect((await client.m1(organizer.scheduleId, organizer.signingKey)).ok).toBe(true)
  now += 5000
  expect((await client.m1(organizer.scheduleId, organizer.signingKey)).ok).toBe(true)
  const times = fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("X-Auth-Timestamp"))
  expect(times).toEqual(["1", "600", "605"])
})
