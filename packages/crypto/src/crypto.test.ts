import { beforeAll, describe, expect, test } from "vitest"
import {
  deriveOrganizer, deriveRespondent, createSchedule, createResponse, verifySchedule, verifyResponse,
  encodeBase64url, decodeBase64url, decodeSeed, hybridSign, signRequest, verifyRequest,
  openScheduleAsOrganizer, openScheduleAsRespondent, openOwnResponse, openResponsesAsOrganizer,
  formMessage, responseMessage, formAad, responseAad, encrypt, pad, sha256, utf8, hybridVerify,
} from "./index"
import { encodeResponseWire, FORM_PADDING_BUCKETS, MAX_CELLS, MAX_DATES, MAX_TIMES, RESPONSE_PADDED_BYTES } from "@sa/shared"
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
  expect(organizer.scheduleId).toBe("79eUVCEe3rTJQiQU_ZnEo1bHa-c1gwIbjL8ZBpwJM1Y")
  expect(respondent.responseId).toBe("S58YU1sS9ccnxNtEehkJSfRLVI8QkEv7VMOwQe-8Pr4")
  expect(encodeBase64url(organizer.formKey)).toBe("-8holbEhJ3ARSPF1OMWR2C4A_tI4FvvQgGEDGZnfTPk")
  const publicKeys = [organizer.publicKey.xWing, organizer.publicKey.mlDsa65, organizer.publicKey.ed25519, respondent.publicKey.mlDsa65, respondent.publicKey.ed25519]
  expect(await Promise.all(publicKeys.map(async key => hex(await sha256(decodeBase64url(key)))))).toEqual(["94620b28200450304df4e92d4005547c19b7b93fff6c309abe83692604df7f2c",
    "c0468ce2024cccd96b34751645469536716c42d2f2136e7bca086e49120b6031",
    "2bca4bceeef2573da9d5d3c90e87c4bc011703cb0401e75cdbb47b5f9a7bca9a",
    "90bb88f2a24f2136b9b68c430b269c6965ccba06af95504690e1d33396610519",
    "c7253556aeb595aeeb9a080279be2399f651f8183671d5c494b4b0b848931751"])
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
    const otherKey = await encrypt(seed, pad(utf8('{"name":"Test","answers":"y"}'), 4096), responseAad(organizer.scheduleId, respondent.responseId, 1))
    expect(await openResponse(resign({ ...response, ...otherKey }))).toMatchObject({ stage: "decrypt", code: "RESPONSE_DECRYPT_FAILED" })
  })
  test("valid AEAD and signature cannot hide invalid plaintext", async () => {
    const invalidForm = await encrypt(organizer.formKey, pad(utf8('{"title":""}'), 1024), formAad(organizer.scheduleId, 1))
    const unsigned = { ...schedule.form, ...invalidForm }
    const signature = encodeBase64url(hybridSign("form", formMessage(organizer.scheduleId, schedule.joinVerifier, unsigned), organizer.signingKey))
    expect(await openForm({ ...schedule, form: { ...unsigned, signature } })).toMatchObject({ stage: "schema", code: "SCHEDULE_SCHEMA_INVALID" })
    const invalidBody = await encrypt(respondent.responseKey, pad(utf8('{"name":"","answers":"y"}'), 4096), responseAad(organizer.scheduleId, respondent.responseId, 1))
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
    const signature = encodeBase64url(hybridSign("form", formMessage(organizer.scheduleId, schedule.joinVerifier, unsigned), organizer.signingKey))
    const record = { ...schedule, form: { ...unsigned, signature } }
    expect(await openScheduleAsRespondent(organizer.scheduleId, encodeBase64url(organizer.formKey), record)).toEqual(
      { ok: false, stage: "decrypt", code: "SCHEDULE_DECRYPT_FAILED" },
    )
  })
})

const fullForm: FormDefinition = {
  ...form, mode: "date", title: "\uD800".repeat(100),
  dates: Array.from({ length: MAX_DATES }, (_, index) => `2026-12-${String(index + 1).padStart(2, "0")}`),
  times: Array.from({ length: MAX_TIMES }, (_, index) => ({
    startMinutes: 1344 + index, endMinutes: 1345 + index,
  })),
  disabledIndexes: Array.from({ length: MAX_CELLS - 1 }, (_, index) => index + 1),
}

test("response ciphertext size is fixed across names, answers and cell counts", async () => {
  const largestBody: ResponseBody = {
    name: "\uD800".repeat(10),
    answers: ["yes", ...Array<null>(MAX_CELLS - 1).fill(null)],
  }
  expect(utf8(JSON.stringify(encodeResponseWire(largestBody)))).toHaveLength(3060)
  const fullGrid = { ...fullForm, disabledIndexes: [] }
  const cases: [FormDefinition, ResponseBody][] = [
    [form, { name: "a", answers: ["yes"] }],
    [fullForm, largestBody],
    [fullGrid, { name: "😀".repeat(10), answers: Array<"maybe">(MAX_CELLS).fill("maybe") }],
    [fullGrid, { name: '"\\'.repeat(5), answers: Array<"no">(MAX_CELLS).fill("no") }],
    [fullGrid, { name: "z", answers: Array<"yes">(MAX_CELLS).fill("yes") }],
    [fullGrid, { name: "z", answers: Array.from({ length: MAX_CELLS }, (_, index) => {
      const answers = ["yes", "maybe", "no"] as const
      return answers[index % answers.length]
    }) }],
  ]
  for (const [definition, value] of cases) {
    const record = await createResponse(organizer.scheduleId, organizer.publicKey.xWing, respondent, definition, 1, value)
    expect(decodeBase64url(record.ciphertext)).toHaveLength(4112)
    expect(await verifyResponse(organizer.scheduleId, record, { form: definition, formVersion: 1 }, { organizer }))
      .toEqual({ ok: true, value })
  }
})

test("forms use all six canonical buckets and the exact boundary moves up", async () => {
  expect(utf8(JSON.stringify(fullForm))).toHaveLength(18735)
  const candidates = [form, ...[20, 60, 96].map(count => ({
    ...fullForm, title: "Test", times: fullForm.times.slice(0, count), disabledIndexes: [],
  })), { ...fullForm, disabledIndexes: fullForm.disabledIndexes.slice(0, 1000) }, fullForm]
  for (const [index, definition] of candidates.entries()) {
    const record = await createSchedule(organizer, definition, 1)
    expect(decodeBase64url(record.form.ciphertext)).toHaveLength(FORM_PADDING_BUCKETS[index] + 16)
    expect(await openForm(record)).toEqual({ ok: true, value: definition })
  }

  const mid = { ...form, dates: fullForm.dates.slice(0, 15), title: "😀".repeat(100) }
  const midRecord = await createSchedule(organizer, mid, 1)
  expect(decodeBase64url(midRecord.form.ciphertext)).toHaveLength(decodeBase64url(schedule.form.ciphertext).length)
  const boundary = { ...mid, dates: fullForm.dates, title: "\uD800".repeat(82) + "a" }
  const lower = { ...boundary, title: boundary.title.slice(0, -1) }
  expect(utf8(JSON.stringify(lower))).toHaveLength(1023)
  expect(utf8(JSON.stringify(boundary))).toHaveLength(1024)
  for (const [definition, size] of [[lower, 1024], [boundary, 2048]] as const) {
    const record = await createSchedule(organizer, definition, 1)
    expect(decodeBase64url(record.form.ciphertext)).toHaveLength(size + 16)
    expect(await openForm(record)).toEqual({ ok: true, value: definition })
  }
})

test("signed, authenticated malformed padding fails at decrypt", async () => {
  const formBytes = utf8(JSON.stringify(form))
  const noMarker = new Uint8Array(1024)
  noMarker.set(formBytes)
  const nonZeroTail = pad(formBytes, 1024)
  nonZeroTail[1023] = 1
  for (const padded of [noMarker, nonZeroTail, pad(formBytes, 2048), pad(formBytes, 1025)]) {
    const sealed = await encrypt(organizer.formKey, padded, formAad(organizer.scheduleId, 1))
    const unsigned = { ...schedule.form, ...sealed }
    const signature = encodeBase64url(hybridSign("form", formMessage(organizer.scheduleId, schedule.joinVerifier, unsigned), organizer.signingKey))
    expect(await openForm({ ...schedule, form: { ...unsigned, signature } })).toMatchObject({ code: "SCHEDULE_DECRYPT_FAILED" })
  }

  const responseBytes = utf8(JSON.stringify(encodeResponseWire(body)))
  const malformedResponse = pad(responseBytes, RESPONSE_PADDED_BYTES)
  malformedResponse[responseBytes.length] = 0
  for (const padded of [malformedResponse, pad(responseBytes, RESPONSE_PADDED_BYTES - 1), pad(responseBytes, RESPONSE_PADDED_BYTES + 1)]) {
    const sealed = await encrypt(respondent.responseKey, padded, responseAad(organizer.scheduleId, respondent.responseId, 1))
    expect(await openResponse(resign({ ...response, ...sealed }))).toMatchObject({ code: "RESPONSE_DECRYPT_FAILED" })
  }
})

test("transplanted wrap and cross-schedule response fail verification", async () => {
  const other = await deriveRespondent(seed)
  const { kemCiphertext, wrapIv, wrappedKey } = await createResponse(organizer.scheduleId, organizer.publicKey.xWing, other, form, 1, body)
  expect(await openResponse(resign({ ...response, kemCiphertext, wrapIv, wrappedKey }))).toMatchObject({ code: "RESPONSE_DECRYPT_FAILED" })
  const another = await deriveOrganizer(respondentSeed)
  expect(await verifyResponse(another.scheduleId, response, { form, formVersion: 1 }, { organizer: another }))
    .toMatchObject({ code: "RESPONSE_SIGNATURE_INVALID" })
})

test("form, response and request signature labels are pairwise distinct", () => {
  const labels = ["form", "response", "request"] as const
  const message = utf8("same message")
  for (const label of labels) {
    const signature = hybridSign(label, message, organizer.signingKey)
    for (const candidate of labels) {
      expect(hybridVerify(candidate, message, signature, organizer.publicKey)).toBe(candidate === label)
    }
  }
})

test("a signed commitment mismatch fails for the organizer and respondent", async () => {
  const record = resign({ ...response, keyCommitment: flip(response.keyCommitment) })
  expect(await openResponse(record)).toMatchObject({ code: "RESPONSE_DECRYPT_FAILED" })
  expect(await openOwnResponse({ scheduleId: organizer.scheduleId, form, formVersion: 1 }, encodeBase64url(respondentSeed), record))
    .toMatchObject({ code: "RESPONSE_DECRYPT_FAILED" })
})

test("join verifier binds both key paths after signature verification", async () => {
  const tampered = { ...schedule, joinVerifier: flip(schedule.joinVerifier) }
  const signature = encodeBase64url(hybridSign(
    "form", formMessage(organizer.scheduleId, tampered.joinVerifier, schedule.form), organizer.signingKey,
  ))
  const resigned = { ...tampered, form: { ...tampered.form, signature } }
  expect(await openScheduleAsRespondent(organizer.scheduleId, encodeBase64url(seed), schedule)).toMatchObject({ code: "SCHEDULE_DECRYPT_FAILED" })
  for (const key of [{ masterSeed: encodeBase64url(seed) }, { formKey: encodeBase64url(organizer.formKey) }]) {
    expect(await verifySchedule(organizer.scheduleId, tampered, key)).toMatchObject({ code: "SCHEDULE_SIGNATURE_INVALID" })
    expect(await verifySchedule(organizer.scheduleId, resigned, key)).toMatchObject({ code: "SCHEDULE_DECRYPT_FAILED" })
  }
})
