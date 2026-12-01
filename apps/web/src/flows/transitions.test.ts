import { describe, expect, test } from "vitest"
import { API_ERROR_STATUS } from "@sa/shared"
import type { ApiErrorCode } from "@sa/shared"
import type { ApiResult } from "../api/client"
import { answerScheduleConfirmation, classifyScheduleVerification, createdConfirmation, deleteScheduleTransition, editScheduleTransition, manageReadTransition, pendingWriteTransition, responseConfirmation, responseReadTransition, scheduleReadTransition, shouldRemovePending, updateResponseRecovery, updateResponseTransition } from "./transitions"
import type { VerificationCode, VerificationStage } from "@sa/crypto"

const ok = (status: number): ApiResult => ({ ok: true, status, value: {} })
const error = (code: ApiErrorCode): ApiResult => ({ ok: false, status: API_ERROR_STATUS[code], code })
const offline: ApiResult = { ok: false, status: 0 }

describe("暗号仕様 §10 日程の照合", () => {
  test.each<[VerificationStage, VerificationCode, string, string]>([
    ["format", "KEY_FORMAT_INVALID", "A2", "M2"],
    ["format", "SCHEDULE_ENVELOPE_INVALID", "A4", "M3"],
    ["identity", "SCHEDULE_KEY_MISMATCH", "A3", "M3"],
    ["signature", "SCHEDULE_SIGNATURE_INVALID", "A4", "M3"],
    ["decrypt", "SCHEDULE_DECRYPT_FAILED", "A2", "M2"],
    ["schema", "SCHEDULE_SCHEMA_INVALID", "A2", "M2"],
    ["identity", "MASTER_KEY_MISMATCH", "A3", "M2"],
  ])("maps %s %s and preserves its code", (stage, code, answer, manage) => {
    const failure = { ok: false as const, stage, code }
    expect(classifyScheduleVerification("answer", failure)).toEqual({ error: answer, code })
    expect(classifyScheduleVerification("edit", failure)).toEqual({ error: manage, code })
  })
})

describe("実装計画 §7.11 R1 / R2 / M1", () => {
  test.each([
    [ok(200), undefined],
    [error("not_found"), "A6"],
    [offline, "A7"],
    [error("internal_error"), "A7"],
  ])("R1 %o", (result, expected) => expect(scheduleReadTransition(result)?.error).toBe(expected))

  test.each([[200, true, undefined], [200, false, "A5b"], [404, undefined, "A5b"], [0, undefined, "A5a"], [500, undefined, "A5a"]])(
    "R2 %i with verification %s", (status, verified, expected) => expect(responseReadTransition(status, verified)?.error).toBe(expected),
  )

  test.each([
    [ok(200), undefined],
    [error("auth_invalid"), "M3"],
    [error("auth_expired"), "M5"],
    [error("auth_required"), "M5"],
    [error("not_found"), "M4"],
    [offline, "M5"],
    [error("internal_error"), "M5"],
  ])("M1 %o", (result, expected) => expect(manageReadTransition(result)?.error).toBe(expected))

  test.each([[ok(200), true, "registered"], [ok(200), false, "unverified"], [error("not_found"), undefined, "missing"], [offline, undefined, "offline"], [error("internal_error"), undefined, "offline"]])(
    "R1 checks pending creation %o", (result, verified, expected) => expect(createdConfirmation(result, verified)).toBe(expected),
  )

  test.each([[200, true, "registered"], [200, false, "unverified"], [422, undefined, "unverified"], [404, undefined, "check_schedule"], [0, undefined, "offline"], [500, undefined, "offline"]])(
    "R2 checks pending response %i", (status, verified, expected) => expect(responseConfirmation(status, verified)).toBe(expected),
  )

  test.each([[ok(200), "missing"], [error("not_found"), "deleted"], [offline, "offline"], [error("internal_error"), "offline"]])(
    "R1 checks whether the response schedule still exists %o", (result, expected) => expect(answerScheduleConfirmation(result)).toBe(expected),
  )
})

describe("実装計画 §7.11 W1 / W2", () => {
  test.each(["W1", "W2"] as const)("%s distinguishes pending outcomes", flow => {
    for (const outcomeUnknown of [false, true]) {
      expect(pendingWriteTransition(flow, ok(201), outcomeUnknown)).toEqual({ action: "registered" })
      expect(pendingWriteTransition(flow, error("already_exists"), outcomeUnknown)).toEqual({ action: "confirm", onMissing: "pending" })
      for (const result of [error("auth_expired"), error("turnstile_unavailable"), error("internal_error"), offline, ok(200)]) {
        expect(pendingWriteTransition(flow, result, outcomeUnknown)).toEqual({ action: "unknown" })
      }
      expect(pendingWriteTransition(flow, error("turnstile_failed"), outcomeUnknown)).toEqual(outcomeUnknown
        ? { action: "confirm", onMissing: "turnstile" } : { action: "retain", reason: "turnstile" })
    }
  })

  test.each(["invalid_json", "invalid_request", "auth_invalid", "auth_required", "payload_too_large", "unsupported_media_type"] as const)(
    "pre-DB %s confirms first only if a previous send is ambiguous", code => {
      for (const flow of ["W1", "W2"] as const) {
        expect(pendingWriteTransition(flow, error(code), false)).toEqual({ action: "reject", reason: "send_error" })
        expect(pendingWriteTransition(flow, error(code), true)).toEqual({ action: "confirm", onMissing: "send_error" })
      }
    },
  )
  test.each([["form_version_mismatch", "changed"], ["response_limit_reached", "limit"]] as const)("W2 handles %s", (code, reason) => {
    expect(pendingWriteTransition("W2", error(code), false)).toEqual({ action: "reject", reason })
    expect(pendingWriteTransition("W2", error(code), true)).toEqual({ action: "confirm", onMissing: reason })
  })
  test.each([true, false])("D-4 W2 404 deletes pending, outcomeUnknown=%s", unknown => {
    expect(pendingWriteTransition("W2", error("not_found"), unknown)).toEqual({ action: "deleted" })
    expect(pendingWriteTransition("W1", error("not_found"), unknown)).toEqual({ action: "unknown" })
  })
})

describe("実装計画 §7.11 W3 / W4 / W5", () => {
  test.each([[ok(200), "updated"], [error("auth_invalid"), "check_schedule"], [error("not_found"), "check_schedule"], [error("form_version_mismatch"), "outdated"], [error("turnstile_failed"), "turnstile"], [error("auth_expired"), "network"], [offline, "network"], [error("internal_error"), "network"]])(
    "W3 %o", (result, expected) => expect(updateResponseTransition(result)).toBe(expected),
  )
  test("W3 recovery checks R1 and preserves verification codes", () => {
    expect(updateResponseRecovery(undefined)).toEqual({ error: "A8" })
    expect(updateResponseRecovery({ error: "A7" })).toEqual({ error: "A7", retry: true })
    for (const error of ["A2", "A3", "A4", "A6"] as const) expect(updateResponseRecovery({ error, code: "test" })).toEqual({ error, code: "test" })
  })
  test.each([[ok(200), "saved"], [error("schedule_locked"), "locked"], [error("form_version_mismatch"), "conflict"], [error("not_found"), "missing"], [error("auth_invalid"), "tampered"], [error("turnstile_failed"), "turnstile"], [error("auth_expired"), "resend"], [offline, "resend"], [error("internal_error"), "resend"], [error("invalid_request"), "send_error"]])(
    "W4 %o", (result, expected) => expect(editScheduleTransition(result)).toBe(expected),
  )
  test.each([[ok(200), "deleted"], [error("not_found"), "deleted"], [error("auth_invalid"), "tampered"], [error("turnstile_failed"), "turnstile"], [error("auth_expired"), "network"], [offline, "network"], [error("internal_error"), "network"]])(
    "W5 %o", (result, expected) => expect(deleteScheduleTransition(result)).toBe(expected),
  )
})

describe("実装計画 §7.12 保留の消去", () => {
  test.each([
    [{ event: "registered", storageSaved: true }, true],
    [{ event: "registered", storageSaved: false }, false],
    [{ event: "backup_confirmed" }, true],
    [{ event: "discarded" }, true],
    [{ event: "deleted" }, true],
    [{ event: "rejected", outcomeUnknown: false }, true],
    [{ event: "rejected", outcomeUnknown: true }, false],
  ] as const)("%o → remove=%s", (event, expected) => expect(shouldRemovePending(event)).toBe(expected))
})
