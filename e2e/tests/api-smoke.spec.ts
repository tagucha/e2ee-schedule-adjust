import { expect, test } from "@playwright/test"
import { createSchedule, deriveOrganizer, randomSeed, signRequest, encodeBase64url } from "@sa/crypto"

test("API §8.2 Wrangler uses the shared local Turnstile mock", async ({ request }) => {
  const organizer = await deriveOrganizer(randomSeed())
  const schedule = await createSchedule(organizer, {
    title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [],
    disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
  }, 1)
  const basePath = "/api/schedules"
  const recordPath = basePath + "/" + schedule.scheduleId
  const token = (action: string) => "mock." + action + "." + encodeBase64url(randomSeed())
  const signed = async (method: "POST" | "DELETE", path: string, payload: unknown) => {
    const data = JSON.stringify(payload)
    const headers = await signRequest({
      timestamp: String(Math.floor(Date.now() / 1000)),
      method, path, body: new TextEncoder().encode(data),
    }, organizer.signingKey)
    return request.fetch(path, { method, data, headers: { ...headers, "Content-Type": "application/json" } })
  }
  const payload = { turnstileToken: token("create"), schedule }
  expect((await signed("POST", basePath, payload)).status()).toBe(201)
  try {
    expect(await (await request.get(recordPath)).json()).toEqual(schedule)
    const duplicate = await signed("POST", basePath, payload)
    expect(duplicate.status()).toBe(403)
    expect(await duplicate.json()).toEqual({ error: { code: "turnstile_failed" } })
  } finally {
    expect((await signed("DELETE", recordPath + "/manage", { turnstileToken: token("schedule-delete") })).status()).toBe(200)
  }
})
