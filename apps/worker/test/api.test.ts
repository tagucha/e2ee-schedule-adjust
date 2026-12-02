import { beforeAll, beforeEach, describe, expect, inject, test, vi } from "vitest"
import { applyD1Migrations } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { createSchedule, createResponse, deriveJoinToken, deriveOrganizer, deriveRespondent, encodeBase64url, signRequest } from "@sa/crypto"
import type { FormDefinition, ResponseRecord } from "@sa/shared"
import { createApp } from "../src/index"
import type { Env } from "../src/index"

const runtime = env as unknown as Pick<Env, "DB">
const bindings = { ...runtime, DB: runtime.DB, TURNSTILE_ALLOWED_HOSTNAMES: "localhost", TURNSTILE_SECRET_KEY: "test" }
const organizer = await deriveOrganizer(new Uint8Array(32))
const respondent = await deriveRespondent(new Uint8Array(32).fill(1))
const other = await deriveRespondent(new Uint8Array(32).fill(2))
const form: FormDefinition = { title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [], disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo" }
const [schedule, updated, alternate] = await Promise.all([1, 2, 2].map(version => createSchedule(organizer, form, version)))
const answer = (version: number, who = respondent, value: "yes" | "no" = "yes") => createResponse(
  organizer.scheduleId, organizer.publicKey.xWing, who, form, version, { name: "Test", answers: [value] },
)
const [response, responseV2, responseV3, responseUpdated] = await Promise.all([answer(1), answer(2), answer(3), answer(1, respondent, "no")])
const joinToken = encodeBase64url(await deriveJoinToken(organizer.formKey, organizer.scheduleId))
const root = "/api/schedules"
const path = `${root}/${organizer.scheduleId}`
const responses = `${path}/responses`
const manage = `${path}/manage`
const edit = `${responses}/${respondent.responseId}`
const now = 1234567890
function gate() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
const token = (action: string) => ({ turnstileToken: action })
const join = { ...token("answer"), joinToken }
const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
  const fields = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams()
  const action = fields.get("response")
  if (action === "unavailable") return Promise.resolve(new Response(null, { status: 500 }))
  if (action === "duplicate") return Promise.resolve(Response.json({ success: false, "error-codes": ["timeout-or-duplicate"] }))
  return Promise.resolve(Response.json({ success: true, action, hostname: action === "foreign" ? "foreign" : "localhost" }))
})
const app = createApp({ fetcher, now: () => now })

beforeAll(async () => { await applyD1Migrations(runtime.DB, inject("migrations")) })
beforeEach(async () => { await runtime.DB.prepare("DELETE FROM schedules").run(); fetcher.mockClear() })

async function request(method: string, url: string, data?: unknown, opts: {
  signer?: typeof organizer.signingKey; timestamp?: number; unsigned?: boolean; raw?: string; type?: string;
  signedPath?: string; signedMethod?: string; signedBody?: string; extra?: Record<string, string>; env?: Env;
} = {}) {
  const body = opts.raw ?? (data === undefined ? undefined : JSON.stringify(data))
  const signer = opts.signer ?? organizer.signingKey
  const headers = opts.unsigned ? {} : await signRequest({
    method: opts.signedMethod ?? method, path: opts.signedPath ?? url,
    timestamp: String(opts.timestamp ?? now), body: new TextEncoder().encode(opts.signedBody ?? body ?? ""),
  }, signer)
  return app.request("http://localhost" + url, { method, body, headers: {
    ...(body !== undefined ? { "Content-Type": opts.type ?? "application/json" } : {}),
    ...headers, ...opts.extra,
  } }, opts.env ?? bindings)
}

async function error(reply: Response, status: number, code: string) {
  expect(reply.status).toBe(status)
  expect(await reply.json()).toEqual({ error: code === "auth_expired" ? { code, serverTime: now } : { code } })
  expect(reply.headers.get("Cache-Control")).toBe("no-store")
  expect(reply.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(reply.headers.get("Referrer-Policy")).toBe("no-referrer")
  expect(reply.headers.get("X-Frame-Options")).toBe("DENY")
}

const create = () => request("POST", root, { ...token("create"), schedule })
const add = (record: ResponseRecord, signer = respondent.signingKey) => request("POST", responses, { ...join, response: record }, { signer })
const patch = (record = updated) => request("PATCH", manage, { ...token("schedule-edit"), form: record.form })
const remove = () => request("DELETE", manage, token("schedule-delete"))
const put = (record: ResponseRecord) => request("PUT", edit, { ...token("answer-update"), response: record }, { signer: respondent.signingKey })

test("API §4 all endpoints return records with no timestamps and delete cascades", async () => {
  expect((await create()).status).toBe(201)
  expect(await (await request("GET", path)).json()).toEqual(schedule)
  expect((await patch()).status).toBe(200)
  expect(await (await request("GET", path)).json()).toEqual(updated)
  expect((await add(responseV2)).status).toBe(201)
  expect(await (await request("GET", edit)).json()).toEqual(responseV2)
  expect(await (await request("GET", manage)).json()).toEqual({ schedule: updated, responses: [responseV2] })
  const replacement = await answer(2, respondent, "no")
  expect((await put(replacement)).status).toBe(200)
  expect(await (await request("GET", edit)).json()).toEqual(replacement)
  expect((await remove()).status).toBe(200)
  await error(await request("GET", path), 404, "not_found")
  await error(await request("GET", edit), 404, "not_found")
  expect(await runtime.DB.prepare("SELECT count(*) AS total FROM responses").first("total")).toBe(0)
})

test("API §6 conflict order, full envelope replay, and version checks", async () => {
  expect((await create()).status).toBe(201)
  await error(await create(), 409, "already_exists")
  expect((await patch()).status).toBe(200)
  expect((await patch()).status).toBe(200)
  for (const field of ["iv", "ciphertext"] as const) {
    await error(await patch({ ...updated, form: { ...updated.form, [field]: alternate.form[field] } }), 409, "form_version_mismatch")
  }
  await error(await add(response), 409, "form_version_mismatch")
  expect((await add(responseV2)).status).toBe(201)
  await error(await add(response), 409, "already_exists")
  await error(await patch(alternate), 409, "schedule_locked")
  expect((await patch()).status).toBe(200)
  await error(await put(response), 409, "form_version_mismatch")
})

async function finishAfter(first: () => Promise<Response>, delayed: () => Promise<Response>, action: string) {
  const reached = gate()
  const release = gate()
  fetcher.mockImplementationOnce(async () => {
    reached.resolve()
    await release.promise
    return Response.json({ success: true, action, hostname: "localhost" })
  })
  const pending = delayed()
  await Promise.race([reached.promise, pending.then(() => { throw new Error("Write did not reach Turnstile") })])
  let completed: Response
  try {
    completed = await first()
  } finally {
    release.resolve()
  }
  return [completed, await pending] as const
}

test.each([
  { version: 1, patchFirst: false, answerStatus: 201, patchStatus: 409 },
  { version: 1, patchFirst: true, answerStatus: 409, patchStatus: 200 },
  { version: 2, patchFirst: false, answerStatus: 409, patchStatus: 200 },
  { version: 2, patchFirst: true, answerStatus: 201, patchStatus: 200 },
  { version: 3, patchFirst: true, answerStatus: 409, patchStatus: 200 },
])("API §6 W2 versus W4, version $version, patch first $patchFirst", async ({ version, patchFirst, answerStatus, patchStatus }) => {
  await create()
  const addResponse = () => add([response, responseV2, responseV3][version - 1])
  const [first, second] = patchFirst
    ? await finishAfter(patch, addResponse, "answer")
    : await finishAfter(addResponse, patch, "schedule-edit")
  const [write, update] = patchFirst ? [second, first] : [first, second]
  if (answerStatus === 409) await error(write, 409, "form_version_mismatch")
  else expect(write.status).toBe(201)
  if (patchStatus === 409) await error(update, 409, "schedule_locked")
  else expect(update.status).toBe(200)
})

test("API §6 W4 competing edits admit only the first form", async () => {
  await create()
  const [first, second] = await finishAfter(patch, () => patch(alternate), "schedule-edit")
  expect(first.status).toBe(200)
  await error(second, 409, "form_version_mismatch")
  expect(await (await request("GET", path)).json()).toEqual(updated)
})

test.each([false, true])("API §6 W2 competing with W5, delete first %s", async deleteFirst => {
  await create()
  const addResponse = () => add(response)
  const [first, second] = deleteFirst
    ? await finishAfter(remove, addResponse, "answer")
    : await finishAfter(addResponse, remove, "schedule-delete")
  const [write, deletion] = deleteFirst ? [second, first] : [first, second]
  if (deleteFirst) await error(write, 404, "not_found")
  else expect(write.status).toBe(201)
  expect(deletion.status).toBe(200)
  await error(await request("GET", edit), 404, "not_found")
})

test("API §6 W3 concurrent writes both succeed and the last D1 write persists", async () => {
  await create()
  await add(response)
  const [first, last] = await finishAfter(() => put(response), () => put(responseUpdated), "answer-update")
  expect(first.status).toBe(200)
  expect(last.status).toBe(200)
  expect(await (await request("GET", edit)).json()).toEqual(responseUpdated)
})

const authenticated = [
  ["POST", root, { ...token("create"), schedule }, organizer.signingKey],
  ["POST", responses, { ...join, response }, respondent.signingKey],
  ["PUT", edit, { ...token("answer-update"), response }, respondent.signingKey],
  ["PATCH", manage, { ...token("schedule-edit"), form: updated.form }, organizer.signingKey],
  ["DELETE", manage, token("schedule-delete"), organizer.signingKey],
  ["GET", manage, undefined, organizer.signingKey],
] as const

describe("API §4.0 and 暗号仕様 §9 authentication", () => {
  test.each(authenticated)("%s validates all signed fields", async (method, url, data, signer) => {
    await create()
    await add(response)
    fetcher.mockClear()
    await error(await request(method, url, data, { unsigned: true }), 401, "auth_required")
    await error(await request(method, url, data, { signer, timestamp: now - 301 }), 401, "auth_expired")
    await error(await request(method, url, data, { signer, timestamp: now + 301 }), 401, "auth_expired")
    for (const change of [{ signer: other.signingKey }, { signedPath: url + "/different" }, { signedMethod: "HEAD" }, { signedBody: "altered" }]) {
      await error(await request(method, url, data, { signer, ...change }), 401, "auth_invalid")
    }
    expect(fetcher).not.toHaveBeenCalled()
    expect((await request(method, url, data, { signer, timestamp: now - 300 })).status).toBe(method === "POST" || method === "PATCH" ? 409 : 200)
  })
})

test("API §4.0 malformed paths, content, signature priority, IDs and Turnstile", async () => {
  for (const url of [path + "/", path + "?", path + "?x=1", root + "/bad", "/api/unknown"]) await error(await request("GET", url), 404, "not_found")
  await error(await request("POST", root, {}, { type: "text/plain", unsigned: true }), 415, "unsupported_media_type")
  await error(await request("POST", root, {}, { extra: { "Content-Length": "98305" }, unsigned: true }), 413, "payload_too_large")
  await error(await request("POST", root, undefined, { raw: " ".repeat(98305), unsigned: true }), 413, "payload_too_large")
  await error(await request("POST", root, undefined, { raw: "!", timestamp: now + 301 }), 401, "auth_expired")
  await error(await request("POST", root, undefined, { raw: "!", signedBody: "{}" }), 400, "invalid_json")
  await error(await request("POST", root, { schedule }), 400, "invalid_request")
  await error(await request("POST", root, { ...token("create"), schedule: { ...schedule, scheduleId: other.responseId } }), 400, "invalid_request")
  await error(await request("POST", root, { ...token("create"), schedule: { ...schedule, form: { ...schedule.form, iv: "A" } } }), 400, "invalid_request")
  expect(fetcher).not.toHaveBeenCalled()
  for (const action of ["answer", "foreign", "duplicate"]) {
    await error(await request("POST", root, { ...token(action), schedule }), 403, "turnstile_failed")
  }
  await error(await request("POST", root, { ...token("unavailable"), schedule }), 503, "turnstile_unavailable")
  expect((await request("POST", root, { ...token("create"), schedule }, { type: "Application/JSON; charset=utf-8" })).status).toBe(201)
  await error(await add({ ...response, responseId: other.responseId }), 400, "invalid_request")
  await add(response)
  await error(await put({ ...response, respondentPublicKey: other.publicKey }), 400, "invalid_request")
})

test("API §6.2 199 plus two concurrent writes permits exactly one", async () => {
  await create()
  const insert = "INSERT INTO responses (id,schedule_id,form_version,respondent_mldsa_pk,respondent_ed25519_pk,key_commitment,iv,ciphertext,kem_ciphertext,wrap_iv,wrapped_key,signature,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
  const timestamp = new Date(now * 1000).toISOString()
  await runtime.DB.batch(Array.from({ length: 199 }, (_, index) => {
    const bytes = new Uint8Array(32).fill(255)
    bytes[0] = index
    return runtime.DB.prepare(insert).bind(encodeBase64url(bytes), organizer.scheduleId, 1,
      response.respondentPublicKey.mlDsa65, response.respondentPublicKey.ed25519, response.keyCommitment, response.iv, response.ciphertext,
      response.kemCiphertext, response.wrapIv, response.wrappedKey, response.signature, timestamp)
  }))
  const otherResponse = await answer(1, other)
  const [first, second] = await finishAfter(() => add(response), () => add(otherResponse, other.signingKey), "answer")
  expect(first.status).toBe(201)
  await error(second, 409, "response_limit_reached")
  const record = await (await request("GET", manage)).json<{ responses: ResponseRecord[] }>()
  expect(record.responses).toHaveLength(200)
  const ids = record.responses.map(row => row.responseId)
  expect(ids).toEqual([...ids].sort())
})

test("API §6.2 missing schedule takes priority over existing response ID", async () => {
  await create()
  expect((await add(response)).status).toBe(201)
  fetcher.mockClear()
  const missing = root + "/" + other.responseId + "/responses"
  await error(await request("POST", missing, { ...join, response }, { signer: respondent.signingKey }), 404, "not_found")
  await error(await request("POST", missing, { ...join, response: await answer(1, other) }, { signer: other.signingKey }), 404, "not_found")
  expect(fetcher).not.toHaveBeenCalled()
})

test("API §10 D1 constraint and ordinary DB exception", async () => {
  await create()
  await add(response)
  await expect(runtime.DB.prepare("UPDATE responses SET form_version = 2 WHERE id = ?")
    .bind(respondent.responseId).run()).rejects.toThrow(/FOREIGN KEY/)
  const brokenDb = { prepare() { throw new Error("D1 failed") } } as unknown as D1Database
  await error(await request("POST", root, { ...token("create"), schedule }, { env: { ...bindings, DB: brokenDb } }), 500, "internal_error")
})

test("API §6.2 future version W2 before and after matching W4", async () => {
  await create()
  await error(await add(responseV2), 409, "form_version_mismatch")
  expect((await patch()).status).toBe(200)
  expect((await add(responseV2)).status).toBe(201)
})

test("API §4.0 bad path IDs short-circuit media type, authentication and Turnstile", async () => {
  const badResponses = "/api/schedules/bad/responses"
  await error(await request("POST", badResponses, {}, { type: "text/plain", unsigned: true }), 404, "not_found")
  await error(await request("GET", "/api/schedules/bad/manage", undefined, { unsigned: true }), 404, "not_found")
  await error(await request("POST", badResponses, { ...join, response }, { signer: respondent.signingKey }), 404, "not_found")
  await error(await request("PUT", responses + "/bad", {}, { type: "text/plain", unsigned: true }), 404, "not_found")
  expect(fetcher).not.toHaveBeenCalled()
})

test.each([
  { method: "POST", url: responses, action: "answer", body: { response, joinToken }, signer: respondent.signingKey, route: "/api/schedules/:scheduleId/responses" },
  { method: "PUT", url: edit, action: "answer-update", body: { response: responseUpdated }, signer: respondent.signingKey, route: "/api/schedules/:scheduleId/responses/:responseId" },
  { method: "PATCH", url: manage, action: "schedule-edit", body: { form: updated.form }, signer: organizer.signingKey, route: "/api/schedules/:scheduleId/manage" },
])("API §10 $method D1 batch exceptions are returned as 500", async ({ method, url, action, body, signer, route }) => {
  await create()
  if (method === "PUT") expect((await add(response)).status).toBe(201)
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined)
  const batch = vi.fn(() => Promise.reject(new Error("D1 batch unavailable")))
  const db = { prepare: runtime.DB.prepare.bind(runtime.DB), batch } as unknown as D1Database
  try {
    const reply = await request(method, url, { ...token(action), ...body }, { signer, env: { ...bindings, DB: db } })
    await error(reply, 500, "internal_error")
    expect(batch).toHaveBeenCalledOnce()
    expect(log).toHaveBeenCalledExactlyOnceWith({
      event: "api_error", method, path: route,
      status: 500, errorType: "unexpected",
    })
    const stored = await request("GET", edit)
    if (method === "PUT") expect(await stored.json()).toEqual(response)
    else await error(stored, 404, "not_found")
    expect(await (await request("GET", path)).json()).toEqual(schedule)
  } finally {
    log.mockRestore()
  }
})

test("W2 requires a valid join token even on a re-signed cross-schedule request", async () => {
  await create()
  const destination = await deriveOrganizer(new Uint8Array(32).fill(2))
  const targetSchedule = await createSchedule(destination, form, 1)
  expect((await request("POST", root, { ...token("create"), schedule: targetSchedule }, { signer: destination.signingKey })).status).toBe(201)
  fetcher.mockClear()
  const signer = { signer: respondent.signingKey }
  await error(await request("POST", responses, { ...token("answer"), response }, signer), 400, "invalid_request")
  await error(await request("POST", responses, { ...join, joinToken: encodeBase64url(new Uint8Array(32)), response }, signer), 401, "auth_invalid")
  await error(await request("POST", `${root}/${destination.scheduleId}/responses`, { ...join, response }, signer), 401, "auth_invalid")
  expect(fetcher).not.toHaveBeenCalled()
  expect((await add(response)).status).toBe(201)
})

test("W1 and W2 reject ciphertext outside the allowed lengths", async () => {
  await create()
  fetcher.mockClear()
  const invalidForm = { ...schedule.form, ciphertext: encodeBase64url(new Uint8Array(1041)) }
  await error(await request("POST", root, { ...token("create"), schedule: { ...schedule, form: invalidForm } }), 400, "invalid_request")
  await error(await add({ ...response, ciphertext: encodeBase64url(new Uint8Array(4111)) }), 400, "invalid_request")
  expect(fetcher).not.toHaveBeenCalled()
})

test.each(authenticated.slice(2))("%s reads only authentication columns for an invalid signature", async (method, url, data) => {
  await create()
  await add(response)
  fetcher.mockClear()
  const prepare = vi.fn(runtime.DB.prepare.bind(runtime.DB))
  const db = { prepare } as unknown as D1Database
  await error(await request(method, url, data, { signer: other.signingKey, env: { ...bindings, DB: db } }), 401, "auth_invalid")
  expect(prepare).toHaveBeenCalledOnce()
  expect(prepare.mock.calls[0][0].split(" from ")[0]).toBe(method === "PUT"
    ? 'select "respondent_mldsa_pk", "respondent_ed25519_pk"'
    : 'select "organizer_xwing_pk", "organizer_mldsa_pk", "organizer_ed25519_pk"')
  expect(fetcher).not.toHaveBeenCalled()
})
