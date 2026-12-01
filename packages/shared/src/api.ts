import { z } from "zod"
import { base64urlnopad } from "@scure/base"
import { MAX_FORM_VERSION, MAX_PLAINTEXT_BYTES, MAX_RESPONSES, MAX_TURNSTILE_TOKEN_LENGTH } from "./constants"

export function decodeCanonicalBase64url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new TypeError("Invalid base64url")
  const decoded = base64urlnopad.decode(text)
  if (base64urlnopad.encode(decoded) !== text) throw new TypeError("Noncanonical base64url")
  return new Uint8Array(decoded)
}

function binary(min: number, max = min) {
  return z.string().min(Math.ceil(min * 4 / 3)).max(Math.ceil(max * 4 / 3)).refine(text => {
    try {
      const { length } = decodeCanonicalBase64url(text)
      return length >= min && length <= max
    } catch {
      return false
    }
  })
}

export const scheduleIdSchema = binary(32)
export const responseIdSchema = scheduleIdSchema
export const signatureSchema = binary(3373)
export const formVersionSchema = z.int().min(1).max(MAX_FORM_VERSION)
const ciphertext = binary(17, MAX_PLAINTEXT_BYTES + 16)
const iv = binary(12)
const publicKey = { mlDsa65: binary(1952), ed25519: binary(32) }
export const signingPublicKeySchema = z.strictObject(publicKey)
export const organizerPublicKeySchema = z.strictObject({ xWing: binary(1216), ...publicKey })
export const formEnvelopeSchema = z.strictObject({ formVersion: formVersionSchema, iv, ciphertext, signature: signatureSchema })
export const scheduleRecordSchema = z.strictObject({
  scheduleId: scheduleIdSchema, organizerPublicKey: organizerPublicKeySchema, form: formEnvelopeSchema,
})
export const responseRecordSchema = z.strictObject({
  responseId: responseIdSchema, respondentPublicKey: signingPublicKeySchema, formVersion: formVersionSchema,
  iv, ciphertext, kemCiphertext: binary(1120), wrapIv: iv, wrappedKey: binary(48), signature: signatureSchema,
})

const turnstileToken = z.string().min(1).max(MAX_TURNSTILE_TOKEN_LENGTH)
export const createScheduleSchema = z.strictObject({ turnstileToken, schedule: scheduleRecordSchema })
  .refine(({ schedule }) => schedule.form.formVersion === 1)
export const writeResponseSchema = z.strictObject({ turnstileToken, response: responseRecordSchema })
export const updateScheduleSchema = z.strictObject({ turnstileToken, form: formEnvelopeSchema })
  .refine(({ form }) => form.formVersion >= 2)
export const deleteScheduleSchema = z.strictObject({ turnstileToken })
export const manageRecordSchema = z.strictObject({
  schedule: scheduleRecordSchema, responses: z.array(responseRecordSchema).max(MAX_RESPONSES),
})

export type SigningPublicKey = z.infer<typeof signingPublicKeySchema>
export type OrganizerPublicKey = z.infer<typeof organizerPublicKeySchema>
export type FormEnvelope = z.infer<typeof formEnvelopeSchema>
export type ScheduleRecord = z.infer<typeof scheduleRecordSchema>
export type ResponseRecord = z.infer<typeof responseRecordSchema>

export const API_ERROR_STATUS = {
  invalid_json: 400,
  invalid_request: 400,
  auth_required: 401,
  auth_expired: 401,
  auth_invalid: 401,
  turnstile_failed: 403,
  not_found: 404,
  already_exists: 409,
  form_version_mismatch: 409,
  schedule_locked: 409,
  response_limit_reached: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  internal_error: 500,
  turnstile_unavailable: 503,
} as const

export type ApiErrorCode = keyof typeof API_ERROR_STATUS
export const apiErrorSchema = z.strictObject({
  error: z.union([
    z.strictObject({ code: z.literal("auth_expired"), serverTime: z.int().positive() }),
    z.strictObject({ code: z.enum(Object.keys(API_ERROR_STATUS) as ApiErrorCode[]).exclude(["auth_expired"]) }),
  ]),
})
