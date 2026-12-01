import { decodeSeed, deriveOrganizer, deriveRespondent, encodeBase64url, openScheduleAsOrganizer, openScheduleAsRespondent, verifyResponse } from "@sa/crypto"
import { api } from "../api/client"
import { vault } from "../keys/vault"
import type { AnswerPending, CreatePending } from "../pending/pending"
import { loadOwn } from "./load"
import type { Loaded } from "./load"

import { answerScheduleConfirmation, createdConfirmation, responseConfirmation, shouldRemovePending } from "./transitions"
import type { PendingEvent } from "./transitions"

export function removePending(event: PendingEvent, id?: string) {
  if (!shouldRemovePending(event)) return
  if (id) vault.remove("pending-answer", id)
  else vault.remove("pending-create")
}

export function finishCreate(pending: CreatePending) {
  const { scheduleId, masterSeed, formKey } = pending
  const master = vault.save("master", scheduleId, masterSeed)
  const form = vault.save("form", scheduleId, formKey)
  const created = vault.save("created", "", JSON.stringify({ scheduleId }))
  const storageSaved = master && form && created
  removePending({ event: "registered", storageSaved })
  return storageSaved
}

export function finishAnswer(id: string, pending: AnswerPending, formSaved = true) {
  const response = vault.save("response", id, pending.responseSeed)
  const answered = vault.save("answered", id, JSON.stringify({ responseId: pending.responseId }))
  const storageSaved = response && answered && formSaved
  removePending({ event: "registered", storageSaved }, id)
  return storageSaved
}

export async function confirmCreate(pending: CreatePending) {
  const response = await api.r1(pending.scheduleId)
  if (!response.ok) return createdConfirmation(response)
  const organizer = await deriveOrganizer(decodeSeed(pending.masterSeed))
  if (encodeBase64url(organizer.formKey) !== pending.formKey) return "unverified"
  const verified = await openScheduleAsOrganizer(pending.scheduleId, pending.masterSeed, response.value)
  return createdConfirmation(response, verified.ok)
}

export async function confirmAnswer(loaded: Loaded, pending: AnswerPending) {
  const answer = await loadOwn(loaded, pending.responseSeed, pending.responseId)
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

export async function sendCreate(pending: CreatePending, token: string) {
  const organizer = await deriveOrganizer(decodeSeed(pending.masterSeed))
  return api.w1(pending.requestBody.schedule, token, organizer.signingKey)
}

export async function sendAnswer(id: string, pending: AnswerPending, token: string) {
  const respondent = await deriveRespondent(decodeSeed(pending.responseSeed))
  return api.w2(id, pending.requestBody.response, token, respondent.signingKey)
}
