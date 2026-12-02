import { expect, test } from "vitest"
import { createSchedule, deriveOrganizer, encodeBase64url } from "@sa/crypto"
import { Vault } from "../keys/vault"
import { readPending, unknownOutcome } from "./pending"

test("実装計画 §7.12 ambiguous delivery sets outcomeUnknown without mutating the pending record", () => {
  const pending = { outcomeUnknown: false }
  expect(unknownOutcome(pending).outcomeUnknown).toBe(true)
  expect(pending.outcomeUnknown).toBe(false)
})

test("create pending returns only validated properties", async () => {
  const seed = new Uint8Array(32)
  const organizer = await deriveOrganizer(seed)
  const schedule = await createSchedule(organizer, {
    title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [],
    disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
  }, 1)
  const entry = {
    kind: "organizer", masterSeed: encodeBase64url(seed), formKey: encodeBase64url(organizer.formKey),
    scheduleId: organizer.scheduleId, requestBody: { schedule }, outcomeUnknown: false,
  }
  const vault = new Vault({
    getItem: () => JSON.stringify({ ...entry, extra: "discarded" }),
    setItem: () => {},
    removeItem: () => {},
  })
  expect(readPending(vault)).toEqual(entry)
  expect(readPending(vault, undefined, true)).toEqual({ ...entry, outcomeUnknown: true })
})
