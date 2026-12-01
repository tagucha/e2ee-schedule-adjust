import { API_ERROR_STATUS } from "@sa/shared"
import type { ApiErrorCode } from "@sa/shared"
import type { WriteResult } from "../db/result"

export class ApiError extends Error {
  constructor(readonly code: ApiErrorCode, readonly serverTime?: number) {
    super(code)
  }

  toResponse() {
    const { code, serverTime } = this
    return Response.json({ error: code === "auth_expired" ? { code, serverTime } : { code } }, { status: API_ERROR_STATUS[code] })
  }
}

export function found<T>(value: T | undefined): T {
  if (value === undefined) throw new ApiError("not_found")
  return value
}

export function requireWrite(result: WriteResult) {
  if (!result.ok) throw new ApiError(result.reason)
}
