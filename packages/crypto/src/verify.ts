import { formDefinitionSchema, RESPONSE_PADDED_BYTES, responseWireSchema, signedResponseSchema, signedScheduleSchema } from "@sa/shared"
import type { FormDefinition, OrganizerPublicKey, ResponseBody, SigningPublicKey } from "@sa/shared"
import { decrypt } from "./aead"
import { decodeBase64url, decodeSeed, formPaddingSize, requireLength, unpad } from "./encoding"
import type { Bytes } from "./encoding"
import { formAad, formMessage, responseAad, responseMessage, unwrapResponseKey } from "./envelopes"
import { computeResponseId, computeScheduleId, deriveOrganizer, deriveRespondent } from "./keys"
import type { Organizer } from "./keys"
import { deriveJoinToken, deriveJoinVerifier, deriveKeyCommitment } from "./kdf"
import { equalBytes } from "./primitives/bytes"
import { hybridVerify } from "./primitives/signature"

const stages = {
  KEY_FORMAT_INVALID: "format",
  MASTER_KEY_MISMATCH: "identity",
  SCHEDULE_ENVELOPE_INVALID: "format",
  SCHEDULE_KEY_MISMATCH: "identity",
  SCHEDULE_SIGNATURE_INVALID: "signature",
  SCHEDULE_DECRYPT_FAILED: "decrypt",
  SCHEDULE_SCHEMA_INVALID: "schema",
  RESPONSE_ENVELOPE_INVALID: "format",
  RESPONSE_ID_MISMATCH: "identity",
  RESPONSE_SIGNATURE_INVALID: "signature",
  RESPONSE_DECRYPT_FAILED: "decrypt",
  RESPONSE_SCHEMA_INVALID: "schema",
} as const

export type VerificationCode = keyof typeof stages
export type VerificationStage = (typeof stages)[VerificationCode]
export type Verified<T> = { ok: true; value: T } | { ok: false; stage: VerificationStage; code: VerificationCode }

function failure(code: VerificationCode): Verified<never> {
  return { ok: false, stage: stages[code], code }
}

export function equalSigningKeys(a: SigningPublicKey, b: SigningPublicKey) {
  return a.mlDsa65 === b.mlDsa65 && a.ed25519 === b.ed25519
}

function equalOrganizerKeys(a: OrganizerPublicKey, b: OrganizerPublicKey) {
  return equalSigningKeys(a, b) && a.xWing === b.xWing
}

function parsePlaintext(bytes: Bytes): unknown {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
}

export async function verifySchedule(scheduleId: string, record: unknown, key: { formKey: string } | { masterSeed: string }): Promise<Verified<FormDefinition>> {
  let code: VerificationCode = "KEY_FORMAT_INVALID"
  try {
    decodeSeed(scheduleId)
    let formKey = decodeSeed("masterSeed" in key ? key.masterSeed : key.formKey)
    code = "SCHEDULE_ENVELOPE_INVALID"
    const schedule = signedScheduleSchema.parse(record)
    let organizer: Organizer | undefined
    if ("masterSeed" in key) {
      code = "MASTER_KEY_MISMATCH"
      organizer = await deriveOrganizer(formKey)
      if (organizer.scheduleId !== scheduleId) return failure(code)
      formKey = organizer.formKey
    }
    const { organizerPublicKey, joinVerifier, form } = schedule
    code = "SCHEDULE_KEY_MISMATCH"
    if (schedule.scheduleId !== scheduleId || await computeScheduleId(organizerPublicKey) !== scheduleId
      || (organizer && !equalOrganizerKeys(organizer.publicKey, organizerPublicKey))) return failure(code)
    code = "SCHEDULE_SIGNATURE_INVALID"
    if (!hybridVerify("form", formMessage(scheduleId, joinVerifier, form), decodeBase64url(form.signature), organizerPublicKey)) return failure(code)
    code = "SCHEDULE_DECRYPT_FAILED"
    if (await deriveJoinVerifier(await deriveJoinToken(formKey, scheduleId)) !== joinVerifier) return failure(code)
    const padded = await decrypt(formKey, form, formAad(scheduleId, form.formVersion))
    const plaintext = unpad(padded)
    if (formPaddingSize(plaintext.length) !== padded.length) return failure(code)
    code = "SCHEDULE_SCHEMA_INVALID"
    return { ok: true, value: formDefinitionSchema.parse(parsePlaintext(plaintext)) }
  } catch {
    return failure(code)
  }
}

export async function verifyResponse(
  scheduleId: string,
  record: unknown,
  context: { form: FormDefinition; formVersion: number },
  key: { organizer: Organizer } | { responseSeed: string; responseId?: string },
): Promise<Verified<ResponseBody>> {
  let code: VerificationCode = "KEY_FORMAT_INVALID"
  try {
    decodeSeed(scheduleId)
    const seed = "responseSeed" in key ? decodeSeed(key.responseSeed) : undefined
    if ("responseSeed" in key && key.responseId !== undefined) decodeSeed(key.responseId)
    code = "RESPONSE_ENVELOPE_INVALID"
    const response = signedResponseSchema.parse(record)
    const { responseId, respondentPublicKey, formVersion } = response
    code = "RESPONSE_ID_MISMATCH"
    if (responseId !== await computeResponseId(respondentPublicKey)) return failure(code)
    const respondent = seed && await deriveRespondent(seed)
    if ("responseSeed" in key && (!respondent || respondent.responseId !== responseId
      || (key.responseId !== undefined && key.responseId !== responseId)
      || !equalSigningKeys(respondent.publicKey, respondentPublicKey))) return failure(code)
    code = "RESPONSE_SIGNATURE_INVALID"
    if (!hybridVerify("response", responseMessage(scheduleId, response), decodeBase64url(response.signature), respondentPublicKey)) return failure(code)
    code = "RESPONSE_DECRYPT_FAILED"
    const responseKey = "organizer" in key
      ? await unwrapResponseKey(scheduleId, response, key.organizer)
      : respondent && respondent.responseKey
    if (!responseKey) return failure(code)
    const commitment = await deriveKeyCommitment(responseKey, scheduleId, responseId)
    if (!equalBytes(commitment, decodeBase64url(response.keyCommitment))) return failure(code)
    const padded = await decrypt(responseKey, response, responseAad(scheduleId, responseId, formVersion))
    const plaintext = unpad(requireLength(padded, RESPONSE_PADDED_BYTES))
    code = "RESPONSE_SCHEMA_INVALID"
    if (context.formVersion !== formVersion) return failure(code)
    return { ok: true, value: responseWireSchema(context.form).parse(parsePlaintext(plaintext)) }
  } catch {
    return failure(code)
  }
}

export type ScheduleContext = { scheduleId: string; form: FormDefinition; formVersion: number }

export function openScheduleAsOrganizer(scheduleId: string, masterSeed: string, scheduleRecord: unknown): Promise<Verified<FormDefinition>> {
  return verifySchedule(scheduleId, scheduleRecord, { masterSeed })
}

export function openScheduleAsRespondent(scheduleId: string, formKey: string, scheduleRecord: unknown): Promise<Verified<FormDefinition>> {
  return verifySchedule(scheduleId, scheduleRecord, { formKey })
}

export function openOwnResponse(scheduleContext: ScheduleContext, responseSeed: string, responseRecord: unknown): Promise<Verified<ResponseBody>> {
  return verifyResponse(scheduleContext.scheduleId, responseRecord, scheduleContext, { responseSeed })
}

export async function openResponsesAsOrganizer(
  scheduleContext: ScheduleContext,
  organizerKeys: Organizer,
  responseRecords: readonly unknown[],
): Promise<Verified<ResponseBody>[]> {
  const results: Verified<ResponseBody>[] = []
  for (const responseRecord of responseRecords) {
    results.push(await verifyResponse(scheduleContext.scheduleId, responseRecord, scheduleContext, { organizer: organizerKeys }))
  }
  return results
}
