import type { Verified } from "@sa/crypto"
import type { ApiResult } from "../api/client"
import type { ErrorId } from "../copy/errors"

export type FlowError = { error: ErrorId; code?: string }

export function classifyScheduleVerification(
  page: "answer" | "edit",
  { stage, code }: Extract<Verified<unknown>, { ok: false }>,
): FlowError {
  if (page === "answer") {
    if (stage === "identity") return { error: "A3", code }
    if (stage === "signature" || code === "SCHEDULE_ENVELOPE_INVALID") return { error: "A4", code }
    return { error: "A2", code }
  }

  const badKey = code === "KEY_FORMAT_INVALID" || code === "MASTER_KEY_MISMATCH"
  return { error: badKey || stage === "decrypt" || stage === "schema" ? "M2" : "M3", code }
}

export function scheduleReadTransition(result: Extract<ApiResult, { ok: false }>): FlowError
export function scheduleReadTransition(result: ApiResult): FlowError | undefined
export function scheduleReadTransition(result: ApiResult): FlowError | undefined {
  if (!result.ok) return { error: result.status === 404 ? "A6" : "A7" }
}

export function responseReadTransition(status: number, verified?: boolean): FlowError | undefined {
  if (verified) return
  return { error: status === 0 || status >= 500 ? "A5a" : "A5b" }
}

export function manageReadTransition(result: Extract<ApiResult, { ok: false }>): FlowError
export function manageReadTransition(result: ApiResult): FlowError | undefined
export function manageReadTransition(result: ApiResult): FlowError | undefined {
  if (result.ok) return
  if (result.status === 404) return { error: "M4" }
  if (result.code === "auth_invalid") return { error: "M3", code: "AUTH_INVALID" }
  return { error: "M5" }
}

export function createdConfirmation(result: ApiResult, verified?: boolean) {
  if (result.ok) return verified ? "registered" : "unverified"
  return result.status === 404 ? "missing" : "offline"
}

export function responseConfirmation(status: number, verified?: boolean) {
  if (status === 404) return "check_schedule"
  if (verified === true) return "registered"
  if (verified === false || status === 422) return "unverified"
  return "offline"
}

export function answerScheduleConfirmation(result: ApiResult) {
  if (result.ok) return "missing"
  return result.status === 404 ? "deleted" : "offline"
}

export type PendingFailure = "pending" | "turnstile" | "send_error" | "changed" | "limit"
type WriteDecision =
  | { action: "registered" | "unknown" | "deleted" }
  | { action: "confirm"; onMissing: PendingFailure }
  | { action: "reject" | "retain"; reason: PendingFailure }

export function pendingWriteTransition(flow: "W1" | "W2", result: ApiResult, outcomeUnknown: boolean): WriteDecision {
  if (result.ok) return { action: result.status === 201 ? "registered" : "unknown" }
  const { code, status } = result
  if (flow === "W2" && status === 404) return { action: "deleted" }

  switch (code) {
    case "already_exists": return { action: "confirm", onMissing: "pending" }
    case "turnstile_failed": return outcomeUnknown ? { action: "confirm", onMissing: "turnstile" } : { action: "retain", reason: "turnstile" }
    case "form_version_mismatch":
      if (flow === "W2") return outcomeUnknown ? { action: "confirm", onMissing: "changed" } : { action: "reject", reason: "changed" }
      return { action: "unknown" }
    case "response_limit_reached":
      if (flow === "W2") return outcomeUnknown ? { action: "confirm", onMissing: "limit" } : { action: "reject", reason: "limit" }
      return { action: "unknown" }
    case "invalid_json":
    case "invalid_request":
    case "auth_invalid":
    case "auth_required":
    case "payload_too_large":
    case "unsupported_media_type":
      return outcomeUnknown ? { action: "confirm", onMissing: "send_error" } : { action: "reject", reason: "send_error" }
    default: return { action: "unknown" }
  }
}

export function updateResponseTransition(result: ApiResult) {
  if (result.ok && result.status === 200) return "updated"
  if (result.status === 404 || (!result.ok && result.code === "auth_invalid")) return "check_schedule"
  if (!result.ok && result.code === "form_version_mismatch") return "outdated"
  if (!result.ok && result.code === "turnstile_failed") return "turnstile"
  return "network"
}

export function updateResponseRecovery(failure?: FlowError): FlowError & { retry?: true } {
  if (!failure) return { error: "A8" }
  return failure.error === "A7" ? { ...failure, retry: true } : failure
}

export function editScheduleTransition(result: ApiResult) {
  if (result.ok) return result.status === 200 ? "saved" : "resend"
  if (result.status === 0 || result.status >= 500) return "resend"
  if (result.status === 404) return "missing"
  switch (result.code) {
    case "auth_expired": return "resend"
    case "schedule_locked": return "locked"
    case "form_version_mismatch": return "conflict"
    case "auth_invalid": return "tampered"
    case "turnstile_failed": return "turnstile"
    default: return "send_error"
  }
}

export function deleteScheduleTransition(result: ApiResult) {
  if (result.status === 404 || (result.ok && result.status === 200)) return "deleted"
  if (!result.ok && result.code === "auth_invalid") return "tampered"
  if (!result.ok && result.code === "turnstile_failed") return "turnstile"
  return "network"
}

export type PendingEvent =
  | { event: "registered"; storageSaved: boolean }
  | { event: "rejected"; outcomeUnknown: boolean }
  | { event: "backup_confirmed" | "discarded" | "deleted" }

export function shouldRemovePending(event: PendingEvent): boolean {
  if (event.event === "registered") return event.storageSaved
  if (event.event === "rejected") return !event.outcomeUnknown
  return true
}
