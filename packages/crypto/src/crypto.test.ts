import { beforeAll, describe, expect, test } from "vitest"
import {
  deriveOrganizer, deriveRespondent, createSchedule, createResponse, verifySchedule, verifyResponse,
  encodeBase64url, decodeBase64url, decodeSeed, hybridSign, signRequest, verifyRequest,
  openScheduleAsOrganizer, openScheduleAsRespondent, openOwnResponse, openResponsesAsOrganizer,
  formMessage, responseMessage, formAad, responseAad, encrypt, sha256,
} from "./index"
import type { FormDefinition, ResponseBody, ScheduleRecord, ResponseRecord } from "@sa/shared"

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
const seed = new Uint8Array(32)
const respondentSeed = new Uint8Array(32).fill(1)
const form: FormDefinition = { title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [], disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo" }
const body: ResponseBody = { name: "Test", answers: ["yes"] }
let organizer: Awaited<ReturnType<typeof deriveOrganizer>>
let respondent: Awaited<ReturnType<typeof deriveRespondent>>
let schedule: ScheduleRecord
let response: ResponseRecord

beforeAll(async () => {
  organizer = await deriveOrganizer(seed)
  respondent = await deriveRespondent(respondentSeed)
  schedule = await createSchedule(organizer, form, 1)
  response = await createResponse(organizer.scheduleId, organizer.publicKey.xWing, respondent, form, 1, body)
})

test("§13 fixed seeds", async () => {
  expect(organizer.scheduleId).toBe("520Hyptd1neJ6J1ZHk2JDzsTszbQ0dYc2WXevhdT70E")
  expect(respondent.responseId).toBe("EdlmAO8Sh_X2bIr1FmXiXqCZ5YP_wio_-TEkkP2iPNc")
  expect(encodeBase64url(organizer.formKey)).toBe("H4_xRnBFPOskYAPVTaVoZSqMVVX0lALktLP0-sOs16Q")
  const publicKeys = [organizer.publicKey.xWing, organizer.publicKey.mlDsa65, organizer.publicKey.ed25519, respondent.publicKey.mlDsa65, respondent.publicKey.ed25519]
  expect(await Promise.all(publicKeys.map(async key => hex(await sha256(decodeBase64url(key)))))).toEqual(["e69a3388fbce322e5eb14294e8bab0f20d7980754ce8de2a0208aff759f62ae5",
    "ac0b3d0c672190db18a089af05f67a309347a8d780a5a4e3edd0cbe4632e14e8",
    "cb834f494ca1d656622ce98426a27fdf6b6c8aa783046fb300be4fd85ab13f37",
    "2976770999d105d88287b5810ccfb5ad6f2076c10491fdf3e73b7ac8f992e2b2",
    "5d744fcef8c94aefcda245f216a4f062cc4c238c21184c283663ae4dfa8e179a"])
})

const openForm = (record: unknown = schedule, id = organizer.scheduleId) =>
  verifySchedule(id, record, { formKey: encodeBase64url(organizer.formKey) })
const openResponse = (record: unknown = response) =>
  verifyResponse(organizer.scheduleId, record, { form, formVersion: 1 }, { organizer })
const flip = (text: string, index = 0) => {
  const bytes = decodeBase64url(text)
  bytes[index] ^= 1
  return encodeBase64url(bytes)
}
const resign = (record: ResponseRecord) => ({
  ...record,
  signature: encodeBase64url(hybridSign("response", responseMessage(organizer.scheduleId, record), respondent.signingKey)),
})

describe("§7–§8・§10 envelopes", () => {
  test("round trips via both key paths and generates fresh IVs", async () => {
    expect(await openForm()).toEqual({ ok: true, value: form })
    expect(await verifySchedule(organizer.scheduleId, schedule, { masterSeed: encodeBase64url(seed) })).toEqual({ ok: true, value: form })
    expect(await openResponse()).toEqual({ ok: true, value: body })
    expect(await verifyResponse(organizer.scheduleId, response, { form, formVersion: 1 }, { responseSeed: encodeBase64url(respondentSeed), responseId: respondent.responseId })).toEqual({ ok: true, value: body })
    expect((await createSchedule(organizer, form, 1)).form.iv).not.toBe(schedule.form.iv)
  })
  test("format and identity precede signature", async () => {
    expect(await openForm({ ...schedule, form: { ...schedule.form, iv: "A" } })).toMatchObject({ stage: "format", code: "SCHEDULE_ENVELOPE_INVALID" })
    expect(await openForm(schedule, respondent.responseId)).toMatchObject({ stage: "identity", code: "SCHEDULE_KEY_MISMATCH" })
    expect(await openForm({ ...schedule, organizerPublicKey: { ...schedule.organizerPublicKey, xWing: flip(schedule.organizerPublicKey.xWing) } })).toMatchObject({ stage: "identity", code: "SCHEDULE_KEY_MISMATCH" })
    expect(await openResponse({ ...response, respondentPublicKey: { ...response.respondentPublicKey, ed25519: flip(response.respondentPublicKey.ed25519) } })).toMatchObject({ stage: "identity", code: "RESPONSE_ID_MISMATCH" })
  })
  test.each([0, 3309])("rejects one valid signature half (offset %i)", async index => {
    expect(await openForm({ ...schedule, form: { ...schedule.form, signature: flip(schedule.form.signature, index) } })).toMatchObject({ stage: "signature", code: "SCHEDULE_SIGNATURE_INVALID" })
  })
  test.each(["iv", "ciphertext", "kemCiphertext", "wrapIv", "wrappedKey"] as const)("detects changed %s at signature", async field => {
    expect(await openResponse({ ...response, [field]: flip(response[field]) })).toMatchObject({ stage: "signature", code: "RESPONSE_SIGNATURE_INVALID" })
  })
  test("valid signature cannot hide broken wrap or incorrect version AAD", async () => {
    for (const changed of [{ ...response, wrappedKey: flip(response.wrappedKey) }, { ...response, formVersion: 2 }]) {
      expect(await openResponse(resign(changed))).toMatchObject({ stage: "decrypt", code: "RESPONSE_DECRYPT_FAILED" })
    }
    const otherKey = await encrypt(seed, new TextEncoder().encode(JSON.stringify(body)), responseAad(organizer.scheduleId, respondent.responseId, 1))
    expect(await openResponse(resign({ ...response, ...otherKey }))).toMatchObject({ stage: "decrypt", code: "RESPONSE_DECRYPT_FAILED" })
  })
  test("valid AEAD and signature cannot hide invalid plaintext", async () => {
    const invalidForm = await encrypt(organizer.formKey, new TextEncoder().encode('{"title":""}'), formAad(organizer.scheduleId, 1))
    const unsigned = { ...schedule.form, ...invalidForm }
    const signature = encodeBase64url(hybridSign("form", formMessage(organizer.scheduleId, unsigned), organizer.signingKey))
    expect(await openForm({ ...schedule, form: { ...unsigned, signature } })).toMatchObject({ stage: "schema", code: "SCHEDULE_SCHEMA_INVALID" })
    const invalidBody = await encrypt(respondent.responseKey, new TextEncoder().encode('{"name":"","answers":[]}'), responseAad(organizer.scheduleId, respondent.responseId, 1))
    expect(await openResponse(resign({ ...response, ...invalidBody }))).toMatchObject({ stage: "schema", code: "RESPONSE_SCHEMA_INVALID" })
  })
})

test("§9 signs exact method, path, bytes and timestamp", async () => {
  const data = { method: "POST", path: "/api/schedules", body: new Uint8Array([1]), timestamp: "1234567890" }
  const headers = await signRequest(data, organizer.signingKey)
  expect(await verifyRequest(data, headers["X-Auth-Signature"], organizer.publicKey)).toBe(true)
  for (const changed of [{ method: "PUT" }, { path: "/api/other" }, { body: new Uint8Array([2]) }, { timestamp: "1234567891" }]) {
    expect(await verifyRequest({ ...data, ...changed }, headers["X-Auth-Signature"], organizer.publicKey)).toBe(false)
  }
})

test.each(["A".repeat(42), "A".repeat(44), "A".repeat(42) + "B", "A".repeat(42) + "=", "A".repeat(43) + "\n"])("§6.1 rejects noncanonical seed %j", text => {
  expect(() => decodeSeed(text)).toThrow()
})

describe("§12.1 public verification entry points", () => {
  const context = (formVersion = 1) => ({ scheduleId: organizer.scheduleId, form, formVersion })

  test("opens the same form via organizer and respondent keys", async () => {
    expect(await openScheduleAsOrganizer(organizer.scheduleId, encodeBase64url(seed), schedule)).toEqual({ ok: true, value: form })
    expect(await openScheduleAsRespondent(organizer.scheduleId, encodeBase64url(organizer.formKey), schedule)).toEqual({ ok: true, value: form })
  })

  test("distinguishes malformed keys from a valid but mismatched master seed", async () => {
    expect(await openScheduleAsOrganizer(organizer.scheduleId, "invalid", schedule)).toEqual({ ok: false, stage: "format", code: "KEY_FORMAT_INVALID" })
    expect(await openScheduleAsOrganizer(organizer.scheduleId, encodeBase64url(respondentSeed), schedule)).toEqual({ ok: false, stage: "identity", code: "MASTER_KEY_MISMATCH" })
    expect(await openOwnResponse(context(), "invalid", response)).toEqual({ ok: false, stage: "format", code: "KEY_FORMAT_INVALID" })
  })

  test("only opens a response belonging to the seed's respondent", async () => {
    expect(await openOwnResponse(context(), encodeBase64url(respondentSeed), response)).toEqual({ ok: true, value: body })
    expect(await openOwnResponse(context(), encodeBase64url(seed), response)).toEqual({ ok: false, stage: "identity", code: "RESPONSE_ID_MISMATCH" })
  })

  test("collects independent verification results in input order", async () => {
    expect(await openResponsesAsOrganizer(context(), organizer, [null, response, { ...response, signature: flip(response.signature) }])).toEqual([
      { ok: false, stage: "format", code: "RESPONSE_ENVELOPE_INVALID" },
      { ok: true, value: body },
      { ok: false, stage: "signature", code: "RESPONSE_SIGNATURE_INVALID" },
    ])
    expect(await openResponsesAsOrganizer(context(2), organizer, [response])).toEqual([
      { ok: false, stage: "schema", code: "RESPONSE_SCHEMA_INVALID" },
    ])
    expect(await verifyResponse(organizer.scheduleId, response, context(2), { organizer })).toEqual(
      { ok: false, stage: "schema", code: "RESPONSE_SCHEMA_INVALID" },
    )
  })

  test("rejects a form re-signed with the wrong version in AAD", async () => {
    const unsigned = { ...schedule.form, formVersion: 2 }
    const signature = encodeBase64url(hybridSign("form", formMessage(organizer.scheduleId, unsigned), organizer.signingKey))
    const record = { ...schedule, form: { ...unsigned, signature } }
    expect(await openScheduleAsRespondent(organizer.scheduleId, encodeBase64url(organizer.formKey), record)).toEqual(
      { ok: false, stage: "decrypt", code: "SCHEDULE_DECRYPT_FAILED" },
    )
  })
})
