import { beforeAll, expect, test, vi } from "vitest"
import { FORM_PADDING_BUCKETS, RESPONSE_PADDED_BYTES } from "@sa/shared"
import type { FormDefinition, ResponseBody, SharedScheduleRecord } from "@sa/shared"
import {
  computeSharedScheduleId, createSharedResponse, createSharedSchedule, decodeBase64url, deriveSharedShareKey,
  encodeBase64url, encrypt, formPaddingSize, frame, openSharedResponse, openSharedSchedule, pad, sha256, utf8,
} from "./index"
import { hkdf } from "./kdf"

const admin = new Uint8Array(32)
const editor = new Uint8Array(32).fill(1)
const form: FormDefinition = {
  title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
const body: ResponseBody = { name: "Test", answers: ["yes"] }
let created: Awaited<ReturnType<typeof createSharedSchedule>>
let answered: Awaited<ReturnType<typeof createSharedResponse>>

beforeAll(async () => {
  created = await createSharedSchedule(form, admin)
  answered = await createSharedResponse(created.schedule.scheduleId, created.shareKey, form, body, editor)
})

function flip(text: string) {
  const bytes = decodeBase64url(text)
  bytes[0] ^= 1
  return encodeBase64url(bytes)
}

function openForm(record: unknown = created.schedule) {
  return openSharedSchedule(created.schedule.scheduleId, record, { shareKey: created.shareKey })
}

test("fixed seed and IV vectors match independent HKDF, AES-GCM and SHA-256", async () => {
  const random = vi.spyOn(crypto, "getRandomValues").mockImplementation(array => {
    if (array instanceof Uint8Array) array.fill(2)
    return array
  })
  try {
    const { schedule, shareKey } = await createSharedSchedule(form, admin)
    expect(shareKey).toBe("vZhkm6Mi6SI8gohsMxtn_BoOQs71YF269p_a3XuUY8c")
    expect(schedule.joinVerifier).toBe("j5eiSdm4_Hq69ZCqKJKTUSop_aCg4vSt3FnIN0I4fJ8")
    expect(schedule.deleteVerifier).toBe("DqA5oEY3EdRvPIrwBk1ImjrK-gwp9iKdwJe6mGpnJcI")
    expect(schedule.scheduleId).toBe("FHGfN8B4OLec_BbHGX-L0KhbAlCf3IsaEPZLyR1YSXw")
    const { response, editVerifier } = await createSharedResponse(schedule.scheduleId, shareKey, form, body, editor)
    expect(editVerifier).toBe("Y9jKxpGsPxtcQ-J-MrXKRqNrwhPIW18HfFJ8Kwk_Fnc")
    expect(response.responseId).toBe("bB0mdCOTq_CzvyE0cUgm2pxj6M1ETaias6n0jz8q3kg")
    expect(encodeBase64url(await sha256(decodeBase64url(response.ciphertext)))).toBe("8Bf3xw4JsFBNUEu6dWbLB-opwSBKnZoNG48e8JsfHJc")
  } finally {
    random.mockRestore()
  }
})

test("opens the schedule with either key and opens new and edited answers", async () => {
  const { schedule, shareKey, adminSeed } = created
  expect(await openForm()).toEqual({ ok: true, value: form })
  expect(await openSharedSchedule(schedule.scheduleId, schedule, { adminSeed })).toEqual({ ok: true, value: form })
  expect(await openSharedResponse(schedule.scheduleId, answered.response, shareKey, form)).toEqual({ ok: true, value: body })
  const editedBody: ResponseBody = { name: "Test", answers: ["no"] }
  const { response, editVerifier } = await createSharedResponse(schedule.scheduleId, shareKey, form, editedBody, editor)
  expect(response.responseId).toBe(answered.response.responseId)
  expect(editVerifier).toBe(answered.editVerifier)
  expect(response.iv).not.toBe(answered.response.iv)
  expect(await openSharedResponse(schedule.scheduleId, response, shareKey, form)).toEqual({ ok: true, value: editedBody })
})

test.each(["iv", "ciphertext", "joinVerifier", "deleteVerifier"] as const)("a one-byte change to %s fails identity", async field => {
  const { schedule } = created
  const changed = field === "iv" || field === "ciphertext"
    ? { ...schedule, form: { ...schedule.form, [field]: flip(schedule.form[field]) } }
    : { ...schedule, [field]: flip(schedule[field]) }
  expect(await openForm(changed)).toMatchObject({ stage: "identity" })
})

test("fails with another share key, another admin seed or an unbound delete verifier", async () => {
  const { schedule, adminSeed, shareKey } = created
  expect(await openSharedSchedule(schedule.scheduleId, schedule, { shareKey: flip(shareKey) })).toMatchObject({ stage: "decrypt" })
  expect(await openSharedSchedule(schedule.scheduleId, schedule, { adminSeed: flip(adminSeed) })).toMatchObject({ stage: "decrypt" })
  const changed = { ...schedule, deleteVerifier: flip(schedule.deleteVerifier) }
  changed.scheduleId = await computeSharedScheduleId(changed)
  expect(await openSharedSchedule(changed.scheduleId, changed, { shareKey })).toEqual({ ok: true, value: form })
  expect(await openSharedSchedule(changed.scheduleId, changed, { adminSeed })).toMatchObject({ stage: "decrypt" })
})

test("a participant's re-encrypted form still needs a new schedule ID", async () => {
  const { schedule } = await createSharedSchedule({ ...form, title: "Changed" }, admin)
  expect(await openForm({ ...schedule, scheduleId: created.schedule.scheduleId })).toMatchObject({ stage: "identity" })
})

test("cannot transplant a response to another response ID or schedule even under the same share key", async () => {
  const { schedule, shareKey } = created
  const other = await createSharedResponse(schedule.scheduleId, shareKey, form, body)
  const transplanted = { ...answered.response, responseId: other.response.responseId }
  expect(await openSharedResponse(schedule.scheduleId, transplanted, shareKey, form)).toMatchObject({ stage: "decrypt" })
  const newSchedule = await createSharedSchedule(form, admin)
  expect(await openSharedResponse(newSchedule.schedule.scheduleId, answered.response, shareKey, form)).toMatchObject({ stage: "decrypt" })
})

test("enforces exact ciphertext lengths and canonical base64url", async () => {
  const { schedule, shareKey } = created
  const noncanonical = "A".repeat(42) + "B"
  expect(await openForm({ ...schedule, deleteVerifier: noncanonical })).toMatchObject({ stage: "format" })
  expect(await openSharedSchedule(schedule.scheduleId, schedule, { shareKey: noncanonical })).toMatchObject({ stage: "format" })
  expect(await openForm({ ...schedule, form: { ...schedule.form, ciphertext: encodeBase64url(new Uint8Array(1041)) } })).toMatchObject({ stage: "format" })
  const response = { ...answered.response, ciphertext: encodeBase64url(new Uint8Array(4111)) }
  expect(await openSharedResponse(schedule.scheduleId, response, shareKey, form)).toMatchObject({ stage: "format" })
})

test("checks padding boundaries and reports authenticated bad plaintext at the right stage", async () => {
  for (const [index, bucket] of FORM_PADDING_BUCKETS.entries()) {
    expect(formPaddingSize(bucket - 1)).toBe(bucket)
    const next = FORM_PADDING_BUCKETS[index + 1]
    if (next) expect(formPaddingSize(bucket)).toBe(next)
    else expect(() => formPaddingSize(bucket)).toThrow(RangeError)
  }
  const formKey = await hkdf(await deriveSharedShareKey(admin), "shared/form-key")
  async function sealAndOpen(padded: Uint8Array<ArrayBuffer>) {
    const envelope = await encrypt(formKey, padded, frame("shared-form-aad"))
    const fields = { ...created.schedule, form: envelope }
    const record: SharedScheduleRecord = { ...fields, scheduleId: await computeSharedScheduleId(fields) }
    return openSharedSchedule(record.scheduleId, record, { shareKey: created.shareKey })
  }
  expect(await sealAndOpen(pad(utf8(JSON.stringify(form)), 2048))).toMatchObject({ stage: "decrypt" })
  expect(await sealAndOpen(new Uint8Array(1024))).toMatchObject({ stage: "decrypt" })
  expect(await sealAndOpen(pad(utf8("{}"), 1024))).toMatchObject({ stage: "schema" })

  const { schedule, shareKey } = created
  const { responseId } = answered.response
  const key = await hkdf(decodeBase64url(shareKey), "shared/response-key", schedule.scheduleId, responseId)
  const aad = frame("shared-response-aad", schedule.scheduleId, responseId)
  const invalidPadding = await encrypt(key, new Uint8Array(RESPONSE_PADDED_BYTES), aad)
  const invalidWire = await encrypt(key, pad(utf8('{"name":"Test","answers":"-"}'), RESPONSE_PADDED_BYTES), aad)
  expect(await openSharedResponse(schedule.scheduleId, { responseId, ...invalidPadding }, shareKey, form)).toMatchObject({ stage: "decrypt" })
  expect(await openSharedResponse(schedule.scheduleId, { responseId, ...invalidWire }, shareKey, form)).toMatchObject({ stage: "schema" })
})
