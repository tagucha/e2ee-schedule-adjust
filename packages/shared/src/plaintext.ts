import { z } from "zod"
import { MAX_CELLS, MAX_DATES, MAX_TIMES } from "./constants"
import { remapDisabledIndexes, slotCount } from "./grid"

export function normalizeText(raw: string): string {
  return raw.replace(/[\p{Cc}\p{Cf}]/gu, char => char === "\u200D" ? char : "").normalize("NFC").trim()
}

export function countCodePoints(text: string): number {
  return [...text].length
}

function normalizedText(max: number) {
  return z.string().refine(text => {
    const length = countCodePoints(text)
    return text === normalizeText(text) && length >= 1 && length <= max
  })
}

const timeRangeSchema = z.strictObject({
  startMinutes: z.int().min(0).max(1439),
  endMinutes: z.int().min(1).max(1440),
}).refine(time => time.startMinutes < time.endMinutes)

export type TimeRange = z.infer<typeof timeRangeSchema>

const compareTime = (left: TimeRange, right: TimeRange) =>
  left.startMinutes - right.startMinutes || left.endMinutes - right.endMinutes
const compareDate = (left: string, right: string) => left < right ? -1 : Number(left > right)
const compareNumber = (left: number, right: number) => left - right

function ascending<T>(values: T[], compare: (left: T, right: T) => number) {
  return values.every((value, index) => index === 0 || compare(values[index - 1], value) < 0)
}

const fields = z.strictObject({
  title: normalizedText(100),
  mode: z.enum(["date", "weekday", "allday"]),
  dates: z.array(z.iso.date()).max(MAX_DATES),
  weekdays: z.array(z.int().min(0).max(6)).max(7),
  times: z.array(timeRangeSchema).max(MAX_TIMES),
  disabledIndexes: z.array(z.int().min(0)).max(MAX_CELLS - 1),
  axesSwapped: z.boolean(),
  timezone: z.literal("Asia/Tokyo"),
})

export const formDefinitionSchema = fields.refine(form => {
  const { mode, dates, weekdays, times, disabledIndexes, axesSwapped } = form
  if (mode === "weekday" ? dates.length > 0 || weekdays.length === 0 : weekdays.length > 0 || dates.length === 0) return false
  if (!ascending(dates, compareDate) || !ascending(weekdays, compareNumber) || !ascending(times, compareTime)) return false
  if (mode === "allday") return times.length === 0 && disabledIndexes.length === 0 && !axesSwapped
  const cells = slotCount(form)
  return cells > 0 && cells <= MAX_CELLS && disabledIndexes.length < cells
    && disabledIndexes.every(index => index < cells) && ascending(disabledIndexes, compareNumber)
})

export type FormDefinition = z.infer<typeof formDefinitionSchema>

export function normalizeFormDraft(draft: FormDefinition): FormDefinition {
  const form = fields.parse({ ...draft, title: normalizeText(draft.title) })
  const dates = [...form.dates].sort(compareDate)
  const weekdays = [...form.weekdays].sort(compareNumber)
  const times = [...form.times].sort(compareTime)
  if (!ascending([...form.disabledIndexes].sort(compareNumber), compareNumber)
    || form.disabledIndexes.some(index => index >= slotCount(form))
    || (form.mode === "allday" && form.disabledIndexes.length > 0)) throw new RangeError("Invalid disabled indexes")
  const disabledIndexes = form.mode === "weekday"
    ? remapDisabledIndexes(form.weekdays, form.times, form.disabledIndexes, weekdays, times)
    : remapDisabledIndexes(form.dates, form.times, form.disabledIndexes, dates, times)
  return formDefinitionSchema.parse({ ...form, dates, weekdays, times, disabledIndexes })
}

const responseBody = z.strictObject({
  name: normalizedText(10),
  answers: z.array(z.enum(["yes", "maybe", "no"]).nullable()).max(MAX_CELLS),
})

export type ResponseBody = z.infer<typeof responseBody>

export function responseBodySchema(form: FormDefinition) {
  const disabled = new Set(form.disabledIndexes)
  const size = slotCount(form)
  return responseBody.refine(({ answers }) =>
    answers.length === size && answers.every((answer, index) => (answer === null) === disabled.has(index)))
}

const wireAnswers = { y: "yes", m: "maybe", n: "no", "-": null } as const
const answerCodes = { yes: "y", maybe: "m", no: "n" } as const

export function responseWireSchema(form: FormDefinition) {
  return z.strictObject({
    name: normalizedText(10),
    answers: z.string().length(slotCount(form)).regex(/^[ymn-]+$/u),
  }).transform(({ name, answers }) => ({
    name,
    answers: [...answers].map(code => wireAnswers[code as keyof typeof wireAnswers]),
  })).pipe(responseBodySchema(form))
}

export function encodeResponseWire({ name, answers }: ResponseBody) {
  return { name, answers: answers.map(answer => answer === null ? "-" : answerCodes[answer]).join("") }
}
