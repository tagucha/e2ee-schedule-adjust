import type { FormDefinition, ResponseBody } from "@sa/shared"
import { dateLabel, fullWeekdays } from "../copy"

function utcDate(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year < 100 ? year + 400 : year, month, day))
  // Date.UTC interprets 0–99 as 1900–1999. The Gregorian cycle repeats every 400 years.
  if (year < 100) date.setUTCFullYear(date.getUTCFullYear() - 400)
  return date
}

export type Answer = NonNullable<ResponseBody["answers"][number]>
export const choices = ["yes", "maybe", "no"] as const
export const candidates = (form: FormDefinition) => form.mode === "weekday" ? form.weekdays : form.dates
export const timeText = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
export const timeValue = (text: string) => {
  const [hours, minutes] = text.split(":").map(Number)
  return hours * 60 + minutes
}
export function candidateLabel(value: string | number) {
  if (typeof value === "number") return fullWeekdays[value]
  const date = new Date(`${value}T00:00:00Z`)
  return dateLabel(date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCDay())
}
export function slots(form: FormDefinition) {
  const disabled = new Set(form.disabledIndexes)
  return candidates(form).flatMap(candidate => (form.mode === "allday" ? [null] : form.times).map(time => {
    const hours = time ? `${timeText(time.startMinutes)}–${timeText(time.endMinutes)}` : ""
    return { key: `${form.mode}/${candidate}/${hours}`, label: [candidateLabel(candidate), hours].filter(Boolean).join(" "), time: hours }
  })).map((slot, index) => ({ ...slot, index, disabled: disabled.has(index) }))
}
export function blankAnswer(form: FormDefinition): ResponseBody {
  return { name: "", answers: slots(form).map(slot => slot.disabled ? null : "no") }
}
export function inheritAnswer(before: FormDefinition, previous: ResponseBody, after: FormDefinition) {
  const available = new Map(slots(before).map(slot => [slot.key, previous.answers[slot.index]]))
  const added = new Set<number>()
  const answers = slots(after).map(slot => {
    if (slot.disabled) return null
    const prior = available.get(slot.key)
    if (prior) return prior
    added.add(slot.index)
    return "no" as const
  })
  return { body: { name: previous.name, answers }, added }
}
export function countAnswers(records: readonly ResponseBody[], index: number) {
  const counts = { yes: 0, maybe: 0, no: 0 }
  for (const record of records) {
    const answer = record.answers[index]
    if (answer) counts[answer]++
  }
  return counts
}
export function heatLevel({ yes, maybe, no }: ReturnType<typeof countAnswers>) {
  const total = yes + maybe + no
  if (!total) return "empty"
  const scoreNumerator = (2 * yes + maybe) * (yes + maybe)
  return Math.min(4, Math.floor(5 * scoreNumerator / (2 * total * total)))
}
const tokyoMonth = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tokyo", year: "numeric", month: "numeric",
})

export function initialCalendarMonth(firstDate: string | undefined, now: Date) {
  if (firstDate) return new Date(`${firstDate.slice(0, 7)}-01T00:00:00Z`)
  const parts = tokyoMonth.formatToParts(now)
  const year = Number(parts.find(part => part.type === "year")?.value)
  const month = Number(parts.find(part => part.type === "month")?.value)
  return new Date(Date.UTC(year, month - 1, 1))
}

export function calendarDays(year: number, month: number) {
  const first = utcDate(year, month, 1)
  const days = utcDate(year, month + 1, 0).getUTCDate()
  return [
    ...Array<null>(first.getUTCDay()).fill(null),
    ...Array.from({ length: days }, (_, index) => utcDate(year, month, index + 1).toISOString().slice(0, 10)),
  ]
}

export function yearStarts(dates: string[]): Set<number> {
  const starts = new Set<number>()
  dates.forEach((date, index) => {
    if (date.slice(0, 4) !== dates[index - 1]?.slice(0, 4)) starts.add(index)
  })
  return starts
}
