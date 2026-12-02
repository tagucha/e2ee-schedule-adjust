import { createScheduleSchema, scheduleIdSchema, scheduleRecordSchema, updateResponseSchema, sharedScheduleRecordSchema, sharedResponseRecordSchema } from "@sa/shared"
import type { PendingAnswer, PendingSchedule } from "@sa/shared"
import type { Vault } from "../keys/vault"

export type CreatePending = PendingSchedule
export type AnswerPending = Extract<PendingAnswer, { kind: "organizer" }>
export type SharedAnswerPending = Extract<PendingAnswer, { kind: "shared" }> & { editing: boolean }
export type Pending = CreatePending | AnswerPending | SharedAnswerPending

export function unknownOutcome<T extends { outcomeUnknown: boolean }>(pending: T): T {
  return { ...pending, outcomeUnknown: true }
}

export function savePending(vault: Vault, pending: Pending, id: string) {
  return "scheduleId" in pending
    ? vault.save("pending-create", "", JSON.stringify(pending))
    : vault.save(pending.kind === "shared" ? "pending-shared-answer" : "pending-answer", id, JSON.stringify(pending))
}

export function readPending(vault: Vault, id?: string, afterReload = false, sharedAnswer = false): Pending | undefined {
  const text = id ? vault.get(sharedAnswer ? "pending-shared-answer" : "pending-answer", id) : vault.get("pending-create")
  try {
    if (!text) return
    const data = JSON.parse(text) as Record<string, unknown>
    if (typeof data.outcomeUnknown !== "boolean" || !data.requestBody || typeof data.requestBody !== "object") return
    const requestBody = { ...data.requestBody, turnstileToken: "placeholder" }
    if (data.kind === "shared") {
      const outcomeUnknown = afterReload || data.outcomeUnknown
      if (!id) {
        const parsed = sharedScheduleRecordSchema.safeParse(Reflect.get(requestBody, "schedule"))
        const adminSeed = scheduleIdSchema.safeParse(data.adminSeed)
        const shareKey = scheduleIdSchema.safeParse(data.shareKey)
        if (parsed.success && parsed.data.scheduleId === data.scheduleId && adminSeed.success && shareKey.success) {
          return { kind: "shared", scheduleId: parsed.data.scheduleId, adminSeed: adminSeed.data, shareKey: shareKey.data,
            requestBody: { schedule: parsed.data }, outcomeUnknown }
        }
      } else if (sharedAnswer) {
        const response = sharedResponseRecordSchema.safeParse(Reflect.get(requestBody, "response"))
        const source = sharedScheduleRecordSchema.safeParse(data.sourceSchedule)
        const editSeed = scheduleIdSchema.safeParse(data.editSeed)
        const editVerifier = scheduleIdSchema.safeParse(Reflect.get(requestBody, "editVerifier"))
        if (response.success && source.success && source.data.scheduleId === id && editSeed.success && editVerifier.success &&
            response.data.responseId === data.responseId && typeof data.editing === "boolean") {
          return { kind: "shared", responseId: response.data.responseId, sourceSchedule: source.data,
            requestBody: { response: response.data, editVerifier: editVerifier.data }, editSeed: editSeed.data,
            editing: data.editing, outcomeUnknown }
        }
      }
      return
    }
    if (data.kind !== "organizer" || sharedAnswer) return
    if (id) {
      const response = updateResponseSchema.safeParse(requestBody)
      const source = scheduleRecordSchema.safeParse(data.sourceSchedule)
      const seed = scheduleIdSchema.safeParse(data.responseSeed)
      if (response.success && source.success && seed.success && source.data.scheduleId === id &&
        source.data.form.formVersion === response.data.response.formVersion &&
        data.responseId === response.data.response.responseId) {
        return {
          kind: "organizer", responseId: response.data.response.responseId, responseSeed: seed.data,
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
        kind: "organizer", masterSeed: seed.data, formKey: key.data, scheduleId: schedule.data.schedule.scheduleId,
        requestBody: { schedule: schedule.data.schedule }, outcomeUnknown: afterReload || data.outcomeUnknown,
      }
    }
  } catch {
    // A malformed storage entry cannot be used to recover a request.
  }
}
