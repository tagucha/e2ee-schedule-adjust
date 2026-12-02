import { decodeSeed, deriveJoinToken, deriveOrganizer, deriveRespondent, encodeBase64url, openScheduleAsOrganizer, openScheduleAsRespondent, verifyResponse } from "@sa/crypto"
import { deriveSharedJoinToken, deriveSharedShareKey, openSharedSchedule } from "@sa/crypto"
import { sharedBoardResponseSchema } from "@sa/shared"
import type { CreatedSchedule } from "@sa/shared"
import type { createClient } from "../api/client"
import type { Vault } from "../keys/vault"
import type { AnswerPending, CreatePending } from "../pending/pending"
import { loadOwn } from "./load"
import type { Loaded } from "./load"

import { answerScheduleConfirmation, createdConfirmation, responseConfirmation, shouldRemovePending } from "./transitions"
import type { PendingEvent } from "./transitions"

export function removePending(event: PendingEvent, id: string | undefined, vault: Vault) {
  if (!shouldRemovePending(event)) return
  if (id) vault.remove("pending-answer", id)
  else vault.remove("pending-create")
}

export function finishCreate(pending: CreatePending, vault: Vault) {
  const { scheduleId } = pending
  const entry: CreatedSchedule = pending.kind === "shared"
    ? { kind: "shared", scheduleId, adminSeed: pending.adminSeed, shareKey: pending.shareKey }
    : { kind: "organizer", scheduleId, masterSeed: pending.masterSeed, formKey: pending.formKey }
  const master = entry.kind === "shared" ? vault.save("shared-admin", scheduleId, entry.adminSeed) : vault.save("master", scheduleId, entry.masterSeed)
  const form = entry.kind === "shared" ? vault.save("shared", scheduleId, entry.shareKey) : vault.save("form", scheduleId, entry.formKey)
  const created = vault.save("created", "", JSON.stringify({ scheduleId, kind: entry.kind }))
  const storageSaved = master && form && created
  removePending({ event: "registered", storageSaved }, undefined, vault)
  return storageSaved
}

export function finishAnswer(id: string, pending: AnswerPending, formSaved: boolean, vault: Vault) {
  const response = vault.save("response", id, pending.responseSeed)
  const answered = vault.save("answered", id, JSON.stringify({ responseId: pending.responseId }))
  const storageSaved = response && answered && formSaved
  removePending({ event: "registered", storageSaved }, id, vault)
  return storageSaved
}

export async function confirmCreate(pending: CreatePending, api: ReturnType<typeof createClient>) {
  if (pending.kind === "shared") {
    const shareKey = await deriveSharedShareKey(decodeSeed(pending.adminSeed))
    if (encodeBase64url(shareKey) !== pending.shareKey) return "unverified"
    const response = await api.getSharedBoard(pending.scheduleId, encodeBase64url(await deriveSharedJoinToken(shareKey)))
    if (!response.ok) return createdConfirmation(response)
    const board = sharedBoardResponseSchema.safeParse(response.value)
    return createdConfirmation(response, board.success && (await openSharedSchedule(pending.scheduleId, board.data.schedule, { adminSeed: pending.adminSeed })).ok)
  }
  const response = await api.r1(pending.scheduleId)
  if (!response.ok) return createdConfirmation(response)
  const organizer = await deriveOrganizer(decodeSeed(pending.masterSeed))
  if (encodeBase64url(organizer.formKey) !== pending.formKey) return "unverified"
  const verified = await openScheduleAsOrganizer(pending.scheduleId, pending.masterSeed, response.value)
  return createdConfirmation(response, verified.ok)
}

export async function confirmAnswer(loaded: Loaded, pending: AnswerPending, api: ReturnType<typeof createClient>) {
  const answer = await loadOwn(loaded, pending.responseSeed, api, pending.responseId)
  const outcome = responseConfirmation(answer.status, answer.verified?.ok)
  if (outcome === "check_schedule") return answerScheduleConfirmation(await api.r1(loaded.scheduleId))
  return outcome
}

export async function openPendingAnswer(id: string, formKey: string, pending: AnswerPending) {
  const opened = await openScheduleAsRespondent(id, formKey, pending.sourceSchedule)
  if (!opened.ok) return
  const verified = await verifyResponse(id, pending.requestBody.response,
    { form: opened.value, formVersion: pending.sourceSchedule.form.formVersion },
    { responseSeed: pending.responseSeed, responseId: pending.responseId },
  )
  if (verified.ok) return { form: opened.value, body: verified.value }
}

export async function sendCreate(pending: CreatePending, token: string, api: ReturnType<typeof createClient>) {
  if (pending.kind === "shared") return api.createSharedSchedule(pending.requestBody.schedule, token)
  const organizer = await deriveOrganizer(decodeSeed(pending.masterSeed))
  return api.w1(pending.requestBody.schedule, token, organizer.signingKey)
}

export async function sendAnswer(id: string, formKey: string, pending: AnswerPending, token: string, api: ReturnType<typeof createClient>) {
  const respondent = await deriveRespondent(decodeSeed(pending.responseSeed))
  const joinToken = encodeBase64url(await deriveJoinToken(decodeSeed(formKey), id))
  return api.w2(id, pending.requestBody.response, token, joinToken, respondent.signingKey)
}
