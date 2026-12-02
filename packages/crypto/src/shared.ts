import {
  encodeResponseWire, formDefinitionSchema, RESPONSE_PADDED_BYTES, responseBodySchema, responseWireSchema,
  sharedResponseRecordSchema, sharedScheduleRecordSchema,
} from "@sa/shared"
import type { FormDefinition, ResponseBody, SharedResponseRecord, SharedScheduleRecord } from "@sa/shared"
import { decrypt, encrypt } from "./aead"
import { decodeBase64url, decodeSeed, encodeBase64url, formPaddingSize, frame, pad, randomSeed, requireLength, sha256, unpad, utf8 } from "./encoding"
import type { Bytes } from "./encoding"
import { deriveJoinVerifier, hkdf } from "./kdf"
import type { VerificationCode, Verified } from "./verify"

const hash = async (label: string, ...fields: Bytes[]) => encodeBase64url(await sha256(frame(label, ...fields)))

export const deriveSharedJoinToken = (shareKey: Bytes) => hkdf(requireLength(shareKey, 32), "shared/join-token")
export const deriveSharedShareKey = (adminSeed: Bytes) => hkdf(requireLength(adminSeed, 32), "shared/share-key")
export const deriveSharedDeleteToken = (adminSeed: Bytes) => hkdf(requireLength(adminSeed, 32), "shared/delete-token")
export const deriveSharedEditToken = (editSeed: Bytes) => hkdf(requireLength(editSeed, 32), "shared/edit-token")
export const deriveSharedDeleteVerifier = (token: Bytes) => hash("delete-verifier", requireLength(token, 32))
export const deriveSharedEditVerifier = (token: Bytes) => hash("edit-verifier", requireLength(token, 32))
export const computeSharedResponseId = (editVerifier: string) => hash("shared-response-id", decodeSeed(editVerifier))

const formKey = (shareKey: Bytes) => hkdf(shareKey, "shared/form-key")
const formAad = () => frame("shared-form-aad")
const responseKey = (shareKey: Bytes, scheduleId: string, responseId: string) =>
  hkdf(shareKey, "shared/response-key", scheduleId, responseId)
const responseAad = (scheduleId: string, responseId: string) => frame("shared-response-aad", scheduleId, responseId)

export function computeSharedScheduleId({ joinVerifier, deleteVerifier, form }: Omit<SharedScheduleRecord, "scheduleId">) {
  return hash("shared-schedule-id", decodeSeed(joinVerifier), decodeSeed(deleteVerifier),
    decodeBase64url(form.iv), decodeBase64url(form.ciphertext))
}

export async function createSharedSchedule(definition: FormDefinition, adminSeed = randomSeed()) {
  const shareKey = await deriveSharedShareKey(adminSeed)
  const encoded = utf8(JSON.stringify(formDefinitionSchema.parse(definition)))
  const [form, joinVerifier, deleteVerifier] = await Promise.all([
    formKey(shareKey).then(key => encrypt(key, pad(encoded, formPaddingSize(encoded.length)), formAad())),
    deriveSharedJoinToken(shareKey).then(deriveJoinVerifier),
    deriveSharedDeleteToken(adminSeed).then(deriveSharedDeleteVerifier),
  ])
  const schedule: SharedScheduleRecord = { scheduleId: await computeSharedScheduleId({ joinVerifier, deleteVerifier, form }), joinVerifier, deleteVerifier, form }
  return { adminSeed: encodeBase64url(adminSeed), shareKey: encodeBase64url(shareKey), schedule }
}

export async function createSharedResponse(scheduleId: string, shareKey: string, form: FormDefinition, body: ResponseBody, editSeed = randomSeed()) {
  decodeSeed(scheduleId)
  const key = decodeSeed(shareKey)
  const encoded = utf8(JSON.stringify(encodeResponseWire(responseBodySchema(form).parse(body))))
  const editVerifier = await deriveSharedEditVerifier(await deriveSharedEditToken(editSeed))
  const responseId = await computeSharedResponseId(editVerifier)
  const sealed = await encrypt(await responseKey(key, scheduleId, responseId),
    pad(encoded, RESPONSE_PADDED_BYTES), responseAad(scheduleId, responseId))
  const response: SharedResponseRecord = { responseId, ...sealed }
  return { editSeed: encodeBase64url(editSeed), editVerifier, response }
}

function parsePlaintext(bytes: Bytes): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
}

const failures = {
  KEY_FORMAT_INVALID: "format",
  SCHEDULE_ENVELOPE_INVALID: "format",
  SCHEDULE_KEY_MISMATCH: "identity",
  SCHEDULE_DECRYPT_FAILED: "decrypt",
  SCHEDULE_SCHEMA_INVALID: "schema",
  RESPONSE_ENVELOPE_INVALID: "format",
  RESPONSE_DECRYPT_FAILED: "decrypt",
  RESPONSE_SCHEMA_INVALID: "schema",
} as const satisfies Partial<Record<VerificationCode, string>>

function failure(code: keyof typeof failures): Verified<never> {
  return { ok: false, stage: failures[code], code }
}

export async function openSharedSchedule(scheduleId: string, record: unknown, key: { shareKey: string } | { adminSeed: string }): Promise<Verified<FormDefinition>> {
  let code: keyof typeof failures = "KEY_FORMAT_INVALID"
  try {
    decodeSeed(scheduleId)
    const seed = decodeSeed("adminSeed" in key ? key.adminSeed : key.shareKey)
    code = "SCHEDULE_ENVELOPE_INVALID"
    const schedule = sharedScheduleRecordSchema.parse(record)
    code = "SCHEDULE_KEY_MISMATCH"
    if (schedule.scheduleId !== scheduleId || await computeSharedScheduleId(schedule) !== scheduleId) return failure(code)
    code = "SCHEDULE_DECRYPT_FAILED"
    const shareKey = "adminSeed" in key ? await deriveSharedShareKey(seed) : seed
    if (await deriveJoinVerifier(await deriveSharedJoinToken(shareKey)) !== schedule.joinVerifier) return failure(code)
    if ("adminSeed" in key && await deriveSharedDeleteVerifier(await deriveSharedDeleteToken(seed)) !== schedule.deleteVerifier) return failure(code)
    const padded = await decrypt(await formKey(shareKey), schedule.form, formAad())
    const plaintext = unpad(padded)
    if (formPaddingSize(plaintext.length) !== padded.length) return failure(code)
    code = "SCHEDULE_SCHEMA_INVALID"
    return { ok: true, value: formDefinitionSchema.parse(parsePlaintext(plaintext)) }
  } catch {
    return failure(code)
  }
}

export async function openSharedResponse(scheduleId: string, record: unknown, shareKey: string, form: FormDefinition): Promise<Verified<ResponseBody>> {
  let code: keyof typeof failures = "KEY_FORMAT_INVALID"
  try {
    decodeSeed(scheduleId)
    const key = decodeSeed(shareKey)
    code = "RESPONSE_ENVELOPE_INVALID"
    const response = sharedResponseRecordSchema.parse(record)
    const { responseId } = response
    code = "RESPONSE_DECRYPT_FAILED"
    const padded = await decrypt(await responseKey(key, scheduleId, responseId), response, responseAad(scheduleId, responseId))
    const plaintext = unpad(requireLength(padded, RESPONSE_PADDED_BYTES))
    code = "RESPONSE_SCHEMA_INVALID"
    return { ok: true, value: responseWireSchema(form).parse(parsePlaintext(plaintext)) }
  } catch {
    return failure(code)
  }
}
