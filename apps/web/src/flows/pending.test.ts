import { expect, test } from "vitest"
import { createSchedule, deriveOrganizer, encodeBase64url, randomSeed } from "@sa/crypto"
import { Vault } from "../keys/vault"
import { readPending, savePending } from "../pending/pending"
import type { CreatePending } from "../pending/pending"
import { finishCreate, removePending } from "./pending"

test("実装計画 §7.12 D-8 a successful registration retains its pending record until confirmed storage succeeds", async () => {
  const seed = randomSeed()
  const organizer = await deriveOrganizer(seed)
  const schedule = await createSchedule(organizer, {
    title: "Private title", mode: "allday", dates: ["2026-12-01"], times: [], weekdays: [],
    axesSwapped: false, disabledIndexes: [], timezone: "Asia/Tokyo",
  }, 1)
  const pending: CreatePending = {
    kind: "organizer", scheduleId: schedule.scheduleId, masterSeed: encodeBase64url(seed), formKey: encodeBase64url(organizer.formKey),
    requestBody: { schedule }, outcomeUnknown: false,
  }
  const stored = new Map<string, string>()
  let fail = true
  const vault = new Vault({
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (fail && key.startsWith("sa:master:")) throw new DOMException("Full", "QuotaExceededError")
      stored.set(key, value)
    },
    removeItem: (key: string) => stored.delete(key),
  })
  try {
    expect(savePending(vault, pending, "")).toBe(true)
    expect(readPending(vault, undefined, true)).toMatchObject({ outcomeUnknown: true })
    expect(finishCreate(pending, vault)).toBe(false)
    expect(stored.get("sa:pending-create")).not.toContain("Private title")
    expect(vault.get("master", pending.scheduleId)).toBe(pending.masterSeed)
    fail = false
    expect(finishCreate(pending, vault)).toBe(true)
    expect(stored.has("sa:pending-create")).toBe(false)
  } finally {
    removePending({ event: "discarded" }, undefined, vault)
    vault.removeSchedule(pending.scheduleId)
  }
})
