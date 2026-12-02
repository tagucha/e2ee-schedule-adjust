import { describe, expect, test } from "vitest"
import { apiErrorSchema, countCodePoints, formDefinitionSchema, normalizeFormDraft, normalizeText, responseBodySchema, scheduleIdSchema, slotCount } from "./index"

const form = {
  title: "日程", mode: "date" as const, dates: ["2028-02-29", "2028-03-01"], weekdays: [],
  times: [{ startMinutes: 0, endMinutes: 15 }, { startMinutes: 15, endMinutes: 30 }],
  disabledIndexes: [0], axesSwapped: false, timezone: "Asia/Tokyo" as const,
}

describe("暗号仕様 §7.1・§8.1・§11", () => {
  test("NFC, trim, remove controls and count code points", () => {
    expect(normalizeText("　か\t\u3099\n　")).toBe("が")
    expect(countCodePoints("𠮷👨‍👩‍👧")).toBe(6)
  })
  test("31 dates, 96 times, 2976 cells", () => {
    const maximum = { ...form, dates: Array.from({ length: 31 }, (_, i) => `2028-01-${String(i + 1).padStart(2, "0")}`), times: Array.from({ length: 96 }, (_, i) => ({ startMinutes: i * 15, endMinutes: (i + 1) * 15 })) }
    expect(slotCount(formDefinitionSchema.parse(maximum))).toBe(2976)
    expect(formDefinitionSchema.safeParse({ ...maximum, dates: [...maximum.dates, "2028-02-01"] }).success).toBe(false)
    expect(formDefinitionSchema.safeParse({ ...maximum, times: [...maximum.times, { startMinutes: 10, endMinutes: 20 }] }).success).toBe(false)
  })
  test.each([{ dates: ["2026-02-29"] }, { dates: [form.dates[1], form.dates[0]] }, { dates: [form.dates[0], form.dates[0]] }, { disabledIndexes: [4] }, { disabledIndexes: [0, 1, 2, 3] }, { disabledIndexes: [0, 0] }, { title: " title " }, { extra: 1 }])("rejects invalid form %j", change => {
    expect(formDefinitionSchema.safeParse({ ...form, ...change }).success).toBe(false)
  })
  test("sorts draft and preserves the disabled candidate/time pair", () => {
    expect(normalizeFormDraft({ ...form, title: "  日程 ", dates: [...form.dates].reverse(), times: [...form.times].reverse() })).toEqual({ ...form, disabledIndexes: [3] })
  })
  test("requires null exactly in disabled cells", () => {
    const schema = responseBodySchema(form)
    expect(schema.safeParse({ name: "𠮷".repeat(10), answers: [null, "yes", "maybe", "no"] }).success).toBe(true)
    expect(schema.safeParse({ name: "𠮷".repeat(11), answers: [null, "yes", "maybe", "no"] }).success).toBe(false)
    expect(schema.safeParse({ name: "a", answers: ["yes", null, "maybe", "no"] }).success).toBe(false)
  })
  test("§7.1 weekday accepts 1–7 distinct weekdays, with no dates", () => {
    const weekday = { ...form, mode: "weekday", dates: [], weekdays: [0, 1, 2, 3, 4, 5, 6], disabledIndexes: [] }
    expect(slotCount(formDefinitionSchema.parse(weekday))).toBe(14)
    expect(slotCount(formDefinitionSchema.parse({ ...weekday, weekdays: [0] }))).toBe(2)
    for (const change of [{ weekdays: [] }, { weekdays: [...weekday.weekdays, 7] },
      { weekdays: [7] }, { weekdays: [-1] }, { weekdays: [0, 0] }, { weekdays: [1, 0] }, { dates: form.dates }]) {
      expect(formDefinitionSchema.safeParse({ ...weekday, ...change }).success).toBe(false)
    }
  })

  test("§7.1 allday accepts 1–31 dates with exactly one cell per date", () => {
    const dates = Array.from({ length: 31 }, (_, i) => "2028-01-" + String(i + 1).padStart(2, "0"))
    const allday = { ...form, mode: "allday", dates, times: [], disabledIndexes: [] }
    expect(slotCount(formDefinitionSchema.parse(allday))).toBe(31)
    expect(slotCount(formDefinitionSchema.parse({ ...allday, dates: dates.slice(0, 1) }))).toBe(1)
    for (const change of [{ dates: [] }, { dates: [...dates, "2028-02-01"] }, { weekdays: [0] },
      { times: form.times }, { disabledIndexes: [0] }, { axesSwapped: true }]) {
      expect(formDefinitionSchema.safeParse({ ...allday, ...change }).success).toBe(false)
    }
  })
  test("API §2.4 error bodies distinguish an expired signature", () => {
    expect(apiErrorSchema.safeParse({ error: { code: "not_found" } }).success).toBe(true)
    expect(apiErrorSchema.safeParse({ error: { code: "auth_expired" } }).success).toBe(false)
    expect(apiErrorSchema.safeParse({ error: { code: "auth_expired", serverTime: 1000 } }).success).toBe(true)
  })
  test("API §3 requires canonical 32-byte IDs", () => {
    expect(scheduleIdSchema.safeParse("A".repeat(43)).success).toBe(true)
    expect(scheduleIdSchema.safeParse("A".repeat(42) + "B").success).toBe(false)
  })
})

test("normalizeText removes bidi overrides and preserves ZWJ emoji", () => {
  expect(normalizeText("a\u202Eb")).toBe("ab")
  expect(normalizeText("👩\u200D💻")).toBe("👩\u200D💻")
})
