import { createScheduleSchema, scheduleIdSchema, scheduleRecordSchema, updateResponseSchema } from "@sa/shared"
import type { ResponseRecord, ScheduleRecord } from "@sa/shared"
import type { Vault } from "../keys/vault"

export type CreatePending = {
  masterSeed: string
  formKey: string
  scheduleId: string
  requestBody: { schedule: ScheduleRecord }
  outcomeUnknown: boolean
}

export type AnswerPending = {
  responseSeed: string
  responseId: string
  requestBody: { response: ResponseRecord }
  sourceSchedule: ScheduleRecord
  outcomeUnknown: boolean
}

export type Pending = CreatePending | AnswerPending

export function unknownOutcome<T extends { outcomeUnknown: boolean }>(pending: T): T {
  return { ...pending, outcomeUnknown: true }
}

export function savePending(vault: Vault, pending: Pending, id: string) {
  return "masterSeed" in pending
    ? vault.save("pending-create", "", JSON.stringify(pending))
    : vault.save("pending-answer", id, JSON.stringify(pending))
}

export function readPending(vault: Vault, id?: string, afterReload = false): Pending | undefined {
  const text = id ? vault.get("pending-answer", id) : vault.get("pending-create")
  try {
    if (!text) return
    const data = JSON.parse(text) as Record<string, unknown>
    if (typeof data.outcomeUnknown !== "boolean" || !data.requestBody || typeof data.requestBody !== "object") return
    const requestBody = { ...data.requestBody, turnstileToken: "placeholder" }
    if (id) {
      const response = updateResponseSchema.safeParse(requestBody)
      const source = scheduleRecordSchema.safeParse(data.sourceSchedule)
      const seed = scheduleIdSchema.safeParse(data.responseSeed)
      if (response.success && source.success && seed.success && source.data.scheduleId === id &&
        source.data.form.formVersion === response.data.response.formVersion &&
        data.responseId === response.data.response.responseId) {
        return {
          responseId: response.data.response.responseId, responseSeed: seed.data,
          requestBody: { response: response.data.response },
          sourceSchedule: source.data, outcomeUnknown: afterReload || data.outcomeUnknown,
        }
      }
      return
    }
    const schedule = createScheduleSchema.safeParse(requestBody)
    const seed = scheduleIdSchema.safeParse(data.masterSeed)
    const key = scheduleIdSchema.safeParse(data.formKey)
    if (schedule.success && seed.success && key.success && data.scheduleId === schedule.data.schedule.scheduleId) {
      return {
        masterSeed: seed.data, formKey: key.data, scheduleId: schedule.data.schedule.scheduleId,
        requestBody: { schedule: schedule.data.schedule }, outcomeUnknown: afterReload || data.outcomeUnknown,
      }
    }
  } catch {
    // A malformed storage entry cannot be used to recover a request.
  }
}
