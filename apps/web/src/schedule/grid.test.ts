import { expect, test } from "vitest"
import type { FormDefinition } from "@sa/shared"
import { calendarDays, countAnswers, heatLevel, inheritAnswer, initialCalendarMonth, yearStarts } from "./grid"

const form: FormDefinition = {
  title: "Test", mode: "allday", dates: ["2028-02-28", "2028-02-29"], times: [], weekdays: [], disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
test("maps responses by candidate value even when positions change", () => {
  const result = inheritAnswer(form, { name: "Test", answers: ["maybe", "yes"] }, { ...form, dates: ["2028-02-29", "2028-03-01"] })
  expect(result.body).toEqual({ name: "Test", answers: ["yes", "no"] })
  expect([...result.added]).toEqual([1])
})
test("represents leap day and aligns the calendar to Sunday", () => {
  const days = calendarDays(2028, 1)
  expect(days.slice(0, 3)).toEqual([null, null, "2028-02-01"])
  expect(days.at(-1)).toBe("2028-02-29")
  expect(calendarDays(2027, 1).at(-1)).toBe("2027-02-28")
  expect(calendarDays(99, 1).at(-1)).toBe("0099-02-28")
})
test.each([[0, 0, 1, 0], [1, 0, 1, 1], [0, 1, 0, 2], [1, 1, 0, 3], [1, 0, 0, 4], [0, 0, 0, "empty"]])(
  "scores %s yes, %s maybe and %s no", (yes, maybe, no, level) => expect(heatLevel({ yes, maybe, no })).toBe(level),
)
test("counts selected responses for the requested cell", () => expect(countAnswers([
  { name: "A", answers: ["yes", "maybe"] }, { name: "B", answers: ["no", "maybe"] },
], 1)).toEqual({ yes: 0, maybe: 2, no: 0 }))

test("UI仕様 §4.9 uses the current Tokyo month before UTC midnight", () => {
  const now = new Date("2026-01-31T15:00:00Z")
  expect(initialCalendarMonth(undefined, now).toISOString()).toBe("2026-02-01T00:00:00.000Z")
  expect(initialCalendarMonth("2026-01-31", now).toISOString()).toBe("2026-01-01T00:00:00.000Z")
})

test("marks the first candidate and each year boundary", () => {
  expect(yearStarts([])).toEqual(new Set())
  expect(yearStarts(["2026-12-31"])).toEqual(new Set([0]))
  expect(yearStarts(["2026-01-01", "2026-12-31"])).toEqual(new Set([0]))
  expect(yearStarts(["2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05"])).toEqual(new Set([0, 2]))
})
