import { formDefinitionSchema, formVersionSchema, MAX_PLAINTEXT_BYTES, responseBodySchema, scheduleIdSchema } from "@sa/shared"
import type { FormDefinition, FormEnvelope, ResponseBody, ResponseRecord, ScheduleRecord } from "@sa/shared"
import { decrypt, encrypt } from "./aead"
import { decodeBase64url, encodeBase64url, frame, requireLength, u32be, utf8 } from "./encoding"
import type { Bytes } from "./encoding"
import { hkdf } from "./kdf"
import type { Organizer, Respondent } from "./keys"
import { hybridSign } from "./primitives/signature"
import { xwingDecapsulate, xwingEncapsulate } from "./primitives/xwing"

export const formAad = (scheduleId: string, version: number) => frame("form-aad", scheduleId, u32be(version))
export const responseAad = (scheduleId: string, responseId: string, version: number) => frame("response-aad", scheduleId, responseId, u32be(version))
const wrapAad = (scheduleId: string, responseId: string, version: number, kem: Bytes) =>
  frame("response-key-wrap-aad", scheduleId, responseId, u32be(version), kem)

export function formMessage(scheduleId: string, form: Omit<FormEnvelope, "signature">) {
  return frame("form", scheduleId, u32be(form.formVersion), decodeBase64url(form.iv), decodeBase64url(form.ciphertext))
}

export function responseMessage(scheduleId: string, response: Omit<ResponseRecord, "signature">) {
  return frame("response", scheduleId, response.responseId, u32be(response.formVersion),
    ...[response.iv, response.ciphertext, response.kemCiphertext, response.wrapIv, response.wrappedKey].map(decodeBase64url))
}

function serialize(data: FormDefinition | ResponseBody): Bytes {
  const bytes = utf8(JSON.stringify(data))
  if (bytes.length > MAX_PLAINTEXT_BYTES) throw new RangeError("Plaintext exceeds limit")
  return bytes
}

export async function createSchedule(organizer: Organizer, definition: FormDefinition, formVersion: number): Promise<ScheduleRecord> {
  formVersionSchema.parse(formVersion)
  const { scheduleId, formKey, signingKey, publicKey } = organizer
  const sealed = await encrypt(formKey, serialize(formDefinitionSchema.parse(definition)), formAad(scheduleId, formVersion))
  const unsigned = { formVersion, ...sealed }
  const signature = encodeBase64url(hybridSign("form", formMessage(scheduleId, unsigned), signingKey))
  return { scheduleId, organizerPublicKey: publicKey, form: { ...unsigned, signature } }
}

export async function createResponse(scheduleId: string, xWing: string, respondent: Respondent, form: FormDefinition, formVersion: number, body: ResponseBody): Promise<ResponseRecord> {
  scheduleIdSchema.parse(scheduleId)
  formVersionSchema.parse(formVersion)
  const { responseId, responseKey, signingKey, publicKey } = respondent
  const encoded = serialize(responseBodySchema(form).parse(body))
  const { cipherText, sharedSecret } = xwingEncapsulate(decodeBase64url(xWing))
  const wrapKey = await hkdf(sharedSecret, "response/wrap-key", scheduleId, responseId, cipherText)
  const [sealed, wrap] = await Promise.all([
    encrypt(responseKey, encoded, responseAad(scheduleId, responseId, formVersion)),
    encrypt(wrapKey, responseKey, wrapAad(scheduleId, responseId, formVersion, cipherText)),
  ])
  const unsigned = {
    responseId, respondentPublicKey: publicKey, formVersion, ...sealed,
    kemCiphertext: encodeBase64url(cipherText), wrapIv: wrap.iv, wrappedKey: wrap.ciphertext,
  }
  return { ...unsigned, signature: encodeBase64url(hybridSign("response", responseMessage(scheduleId, unsigned), signingKey)) }
}

export async function unwrapResponseKey(scheduleId: string, response: ResponseRecord, organizer: Organizer): Promise<Bytes> {
  const { responseId, formVersion, kemCiphertext, wrapIv, wrappedKey } = response
  const kem = decodeBase64url(kemCiphertext)
  const sharedSecret = xwingDecapsulate(kem, organizer.xwingSecretKey)
  const key = await hkdf(sharedSecret, "response/wrap-key", scheduleId, responseId, kem)
  return requireLength(await decrypt(key, { iv: wrapIv, ciphertext: wrappedKey }, wrapAad(scheduleId, responseId, formVersion, kem)), 32)
}
