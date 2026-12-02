import { decodeSeed, deriveOrganizer, deriveRespondent, encodeBase64url, openScheduleAsOrganizer, openScheduleAsRespondent, verifyResponse } from "@sa/crypto"
import type { ScheduleContext, VerificationStage, Verified } from "@sa/crypto"
import { MAX_RESPONSES, scheduleIdSchema, scheduleRecordSchema } from "@sa/shared"
import type { FormDefinition, ResponseBody, ScheduleRecord } from "@sa/shared"
import type { createClient } from "../api/client"
import { classifyScheduleVerification, manageReadTransition, scheduleReadTransition } from "./transitions"
import type { FlowError } from "./transitions"
import type { Vault } from "../keys/vault"

export type Loaded = ScheduleContext & { record: ScheduleRecord }
export type Managed = Loaded & { responseCount: number; responses: ResponseBody[]; excluded: Partial<Record<VerificationStage, number>> }

function verifiedSchedule(id: string, raw: unknown, verified: Verified<FormDefinition>): Loaded | undefined {
  if (!verified.ok) return
  const record = scheduleRecordSchema.safeParse(raw)
  if (record.success) return { scheduleId: id, form: verified.value, formVersion: record.data.form.formVersion, record: record.data }
}

export async function loadAnswer(id: string, key: string, api: ReturnType<typeof createClient>): Promise<Loaded | FlowError> {
  const result = await api.r1(id)
  if (!result.ok) return scheduleReadTransition(result)
  const verified = await openScheduleAsRespondent(id, key, result.value)
  if (!verified.ok) return classifyScheduleVerification("answer", verified)
  return verifiedSchedule(id, result.value, verified) ?? { error: "A4", code: "SCHEDULE_ENVELOPE_INVALID" }
}

export async function loadOwn(loaded: Loaded, seed: string, api: ReturnType<typeof createClient>, expectedId?: string) {
  const respondent = await deriveRespondent(decodeSeed(seed))
  if (expectedId && expectedId !== respondent.responseId) return { status: 422, verified: undefined }
  const result = await api.r2(loaded.scheduleId, respondent.responseId)
  return { status: result.status,
    verified: result.ok ? await verifyResponse(loaded.scheduleId, result.value, loaded, { responseSeed: seed, responseId: respondent.responseId }) : undefined }
}

export async function loadManage(id: string, seed: string, api: ReturnType<typeof createClient>, vault: Vault): Promise<Managed | FlowError> {
  if (!scheduleIdSchema.safeParse(seed).success) return { error: "M2", code: "KEY_FORMAT_INVALID" }
  const organizer = await deriveOrganizer(decodeSeed(seed))
  if (organizer.scheduleId !== id) return { error: "M2", code: "MASTER_KEY_MISMATCH" }
  const result = await api.m1(id, organizer.signingKey)
  if (!result.ok) return manageReadTransition(result)
  if (typeof result.value !== "object" || !result.value) return { error: "M3" }
  const { schedule, responses } = result.value as { schedule?: unknown; responses?: unknown }
  if (!Array.isArray(responses) || responses.length > MAX_RESPONSES) return { error: "M3" }
  const verified = await openScheduleAsOrganizer(id, seed, schedule)
  if (!verified.ok) return classifyScheduleVerification("edit", verified)
  const loaded = verifiedSchedule(id, schedule, verified)
  if (!loaded) return { error: "M3" }
  const valid: ResponseBody[] = []
  const excluded: Managed["excluded"] = {}
  for (const envelope of responses as unknown[]) {
    const response = await verifyResponse(id, envelope, loaded, { organizer })
    if (response.ok) valid.push(response.value)
    else excluded[response.stage] = (excluded[response.stage] ?? 0) + 1
  }
  vault.remember("form", id, encodeBase64url(organizer.formKey))
  return { ...loaded, responseCount: responses.length, responses: valid, excluded }
}
