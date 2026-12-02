import { applyD1Migrations } from "cloudflare:test"
import { env } from "cloudflare:workers"
import { beforeAll, beforeEach, expect, inject, test, vi } from "vitest"
import {
  createSharedResponse, createSharedSchedule, decodeSeed, deriveSharedDeleteToken, deriveSharedEditToken,
  deriveSharedJoinToken, encodeBase64url,
} from "@sa/crypto"
import { sharedBoardResponseSchema } from "@sa/shared"
import type { FormDefinition } from "@sa/shared"
import { createApp } from "../src/index"
import type { Env } from "../src/index"

const { DB } = env as unknown as Pick<Env, "DB">
const bindings = { DB, TURNSTILE_ALLOWED_HOSTNAMES: "localhost", TURNSTILE_SECRET_KEY: "test" }
const form: FormDefinition = {
  title: "Test", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
const { schedule, shareKey, adminSeed } = await createSharedSchedule(form)
const other = await createSharedSchedule(form)
const { scheduleId } = schedule
const answer = (value: "yes" | "no" = "yes", seed?: Uint8Array<ArrayBuffer>) =>
  createSharedResponse(scheduleId, shareKey, form, { name: "Test", answers: [value] }, seed)
const { response, editVerifier, editSeed } = await answer()
const [joinToken, deleteToken, editToken] = await Promise.all([
  deriveSharedJoinToken(decodeSeed(shareKey)),
  deriveSharedDeleteToken(decodeSeed(adminSeed)),
  deriveSharedEditToken(decodeSeed(editSeed)),
]).then(values => values.map(encodeBase64url))
const wrong = encodeBase64url(new Uint8Array(32))
const root = "/api/shared"
const board = `${root}/${scheduleId}`
const collection = `${board}/responses`
const item = `${collection}/${response.responseId}`
const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => {
  const action = (init?.body as URLSearchParams).get("response")
  return Promise.resolve(Response.json({ success: true, action, hostname: "localhost" }))
})
const now = 1234567890
const app = createApp({ fetcher, now: () => now })

beforeAll(async () => { await applyD1Migrations(DB, inject("migrations")) })
beforeEach(async () => {
  await DB.batch(["DELETE FROM shared_schedules", "DELETE FROM shared_deleted_schedules"].map(sql => DB.prepare(sql)))
  fetcher.mockClear()
})

async function send(method: string, path: string, body?: unknown, options: {
  token?: string; type?: string; raw?: string; db?: D1Database;
} = {}) {
  const raw = options.raw ?? (body === undefined ? undefined : JSON.stringify(body))
  const headers = new Headers()
  if (raw !== undefined) headers.set("Content-Type", options.type ?? "application/json")
  if (options.token !== undefined) headers.set("X-Schedule-Token", options.token)
  const reply = await app.request("http://localhost" + path, { method, body: raw, headers }, { ...bindings, DB: options.db ?? DB })
  expect(reply.headers.get("Cache-Control")).toBe("no-store")
  expect(reply.headers.get("X-Content-Type-Options")).toBe("nosniff")
  expect(reply.headers.get("Referrer-Policy")).toBe("no-referrer")
  expect(reply.headers.get("X-Frame-Options")).toBe("DENY")
  expect(reply.headers.has("Access-Control-Allow-Origin")).toBe(false)
  return reply
}

async function error(reply: Promise<Response>, status: number, code: string) {
  const result = await reply
  expect(result.status).toBe(status)
  expect(await result.json()).toEqual({ error: { code } })
}

const create = (record = schedule) => send("POST", root, { turnstileToken: "create", schedule: record })
const addBody = { turnstileToken: "answer", joinToken, editVerifier, response }
const editBody = { turnstileToken: "answer-update", editToken, response }
const deleteBody = { turnstileToken: "schedule-delete", deleteToken }
const read = () => send("GET", board, undefined, { token: joinToken })
const add = () => send("POST", collection, addBody)

test("SW1, SR1, SW2, SW3 and SW5 succeed, cascade and prevent re-registration", async () => {
  const created = await create()
  expect(created.status).toBe(201)
  expect(await created.json()).toEqual({ scheduleId })
  expect(await (await read()).json()).toEqual({ schedule, responses: [] })
  await error(create(), 409, "already_exists")
  const added = await add()
  expect(added.status).toBe(201)
  expect(await added.json()).toEqual({ responseId: response.responseId })
  await error(add(), 409, "already_exists")
  expect(await (await read()).json()).toEqual({ schedule, responses: [response] })
  const updatedResponse = (await answer("no", decodeSeed(editSeed))).response
  const updated = await send("PUT", item, { ...editBody, response: updatedResponse })
  expect(updated.status).toBe(200)
  expect(await updated.json()).toEqual({ responseId: response.responseId })
  const boardReply = await read()
  expect(boardReply.status).toBe(200)
  expect(sharedBoardResponseSchema.parse(await boardReply.json())).toEqual({ schedule, responses: [updatedResponse] })
  const deleted = await send("DELETE", board, deleteBody)
  expect(deleted.status).toBe(200)
  expect(await deleted.json()).toEqual({})
  await error(read(), 404, "not_found")
  await error(send("DELETE", board, deleteBody), 404, "not_found")
  expect(await DB.prepare("SELECT count(*) AS total FROM shared_responses").first("total")).toBe(0)
  expect(await DB.prepare("SELECT id FROM shared_deleted_schedules").first("id")).toBe(scheduleId)
  await error(create(), 409, "already_exists")
})

test("SR1 checks only the verifier before returning 401 or 404", async () => {
  const prepare = vi.fn(DB.prepare.bind(DB))
  const batch = vi.fn(DB.batch.bind(DB))
  const db = { prepare, batch } as unknown as D1Database
  await error(send("GET", board, undefined, { db }), 404, "not_found")
  await create()
  for (const token of [undefined, wrong, "A".repeat(42) + "B"]) {
    prepare.mockClear()
    await error(send("GET", board, undefined, { token, db }), 401, "auth_invalid")
    expect(prepare.mock.calls).toEqual([['select "join_verifier" from "shared_schedules" where "shared_schedules"."id" = ?']])
    expect(batch).not.toHaveBeenCalled()
  }
  expect((await send("GET", board, undefined, { token: joinToken, db })).status).toBe(200)
  expect(batch).toHaveBeenCalledOnce()
})

test("write validation and auth run before Turnstile in pipeline order", async () => {
  await error(create({ ...schedule, deleteVerifier: wrong }), 400, "invalid_request")
  await error(add(), 404, "not_found")
  expect(fetcher).not.toHaveBeenCalled()
  await create()
  await create(other.schedule)
  await add()
  fetcher.mockClear()
  await error(send("POST", collection, undefined, { type: "text/plain", raw: "x".repeat(98305) }), 415, "unsupported_media_type")
  await error(send("POST", collection, undefined, { raw: "x".repeat(98305) }), 413, "payload_too_large")
  await error(send("POST", collection, undefined, { raw: "!" }), 400, "invalid_json")
  await error(send("POST", collection, { ...addBody, extra: true }), 400, "invalid_request")
  for (const candidate of [undefined, wrong, "bad"]) {
    await error(send("POST", collection, { ...addBody, joinToken: candidate }), 401, "auth_invalid")
    await error(send("PUT", item, { ...editBody, editToken: candidate }), 401, "auth_invalid")
    await error(send("DELETE", board, { ...deleteBody, deleteToken: candidate }), 401, "auth_invalid")
  }
  await error(send("POST", collection, { ...addBody, editVerifier: wrong }), 400, "invalid_request")
  await error(send("PUT", item, { ...editBody, response: { ...response, responseId: wrong } }), 400, "invalid_request")
  await error(send("PUT", `${root}/${other.schedule.scheduleId}/responses/${response.responseId}`, editBody), 404, "not_found")
  expect(fetcher).not.toHaveBeenCalled()
  await error(send("POST", collection, { ...addBody, turnstileToken: "create" }), 403, "turnstile_failed")
  expect(fetcher).toHaveBeenCalledOnce()
})

test("two concurrent SW2 requests at 199 rows only admit one and SR1 is ordered and bounded", async () => {
  await create()
  const statement = "INSERT INTO shared_responses (id, schedule_id, edit_verifier, iv, ciphertext, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  const seedIds = Array.from({ length: 199 }, (_, index) => encodeBase64url(new Uint8Array(32).fill(index)))
  const early = new Date((now - 1) * 1000).toISOString()
  await DB.batch(seedIds.map(id => DB.prepare(statement).bind(id, scheduleId, wrong, response.iv, response.ciphertext, early)))
  const second = await answer()
  let arrived = 0
  let release!: () => void
  const bothAtTurnstile = new Promise<void>(resolve => { release = resolve })
  const synchronize = async () => {
    if (++arrived === 2) release()
    await bothAtTurnstile
    return Response.json({ success: true, action: "answer", hostname: "localhost" })
  }
  fetcher.mockImplementationOnce(synchronize).mockImplementationOnce(synchronize)
  const results = await Promise.all([
    add(),
    send("POST", collection, { ...addBody, response: second.response, editVerifier: second.editVerifier }),
  ])
  expect(results.map(result => result.status).sort()).toEqual([201, 409])
  expect(await results.find(result => result.status === 409)?.json()).toEqual({ error: { code: "response_limit_reached" } })
  const accepted = await results.find(result => result.status === 201)?.json() as { responseId: string }
  // An extra row inserted directly verifies SR1's independent read limit.
  await DB.prepare(statement).bind(encodeBase64url(new Uint8Array(32).fill(255)), scheduleId, wrong, response.iv, response.ciphertext,
    new Date((now + 1) * 1000).toISOString()).run()
  const boardReply = sharedBoardResponseSchema.parse(await (await read()).json())
  expect(boardReply.responses.map(row => row.responseId)).toEqual([...seedIds.sort(), accepted.responseId])
})

test("concurrent SW3 updates leave the final write", async () => {
  await create()
  await add()
  const newer = (await answer("no", decodeSeed(editSeed))).response
  let release!: () => void
  let reached!: () => void
  const pause = new Promise<void>(resolve => { release = resolve })
  const entered = new Promise<void>(resolve => { reached = resolve })
  fetcher.mockImplementationOnce(async () => {
    reached()
    await pause
    return Response.json({ success: true, action: "answer-update", hostname: "localhost" })
  })
  const last = send("PUT", item, { ...editBody, response: newer })
  await Promise.race([entered, last.then(() => { throw new Error("The update did not reach Turnstile") })])
  try {
    expect((await send("PUT", item, editBody)).status).toBe(200)
  } finally {
    release()
  }
  expect((await last).status).toBe(200)
  expect(await (await read()).json()).toEqual({ schedule, responses: [newer] })
})
