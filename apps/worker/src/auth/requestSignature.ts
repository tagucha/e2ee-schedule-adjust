import { MAX_AUTH_SKEW_SECONDS, signatureSchema } from "@sa/shared"
import { ApiError } from "../http/errors"

export function parseAuth(headers: Headers) {
  const timestamp = headers.get("X-Auth-Timestamp")
  const signature = signatureSchema.safeParse(headers.get("X-Auth-Signature"))
  if (!timestamp || !/^[1-9][0-9]{0,11}$/.test(timestamp) || !signature.success) throw new ApiError("auth_required")
  return { timestamp, signature: signature.data }
}

export function validateTimestamp(timestamp: string, now: number) {
  if (Math.abs(now - Number(timestamp)) > MAX_AUTH_SKEW_SECONDS) throw new ApiError("auth_expired", now)
}
