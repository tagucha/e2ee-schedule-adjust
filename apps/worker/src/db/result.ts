import type { ApiErrorCode } from "@sa/shared"

export type WriteResult = { ok: true } | { ok: false; reason: ApiErrorCode }

export function writeResult(reason: ApiErrorCode | null = null): WriteResult {
  return reason ? { ok: false, reason } : { ok: true }
}
