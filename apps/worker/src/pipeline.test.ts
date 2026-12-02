import { describe, expect, test, vi } from "vitest"
import { classifyCreateResponse, classifyUpdateForm, classifyUpdateResponse } from "./db/conflicts"
import { isCanonicalApiPath } from "./http/path"
import { requestMessage } from "@sa/crypto"
import { ApiError } from "./http/errors"
import { isJson, exceedsBodyLimit, readBody } from "./http/body"
import { parseAuth, validateTimestamp } from "./auth/requestSignature"
import { runPipeline } from "./pipeline"
import { assessSiteverify, verifyTurnstile } from "./turnstile"
import { deleteScheduleSchema } from "@sa/shared"

const auth = { "X-Auth-Timestamp": "1000", "X-Auth-Signature": "A".repeat(4498) }

test.each([[" Application/JSON ; charset=utf-8", true], ["text/json", false], [null, false]])("API §2.1 Content-Type %j", (value, expected) => {
  expect(isJson(value)).toBe(expected)
})

test.each([["/api/schedules", true], ["/api/schedules/", false], ["/api/schedules?", false], ["/api/%73chedules", false]])("API §4.0 canonical URL %s", (path, expected) => {
  expect(isCanonicalApiPath("http://localhost" + path)).toBe(expected)
})

test("暗号仕様 §9.2 request message frames the exact method, path and body hash", async () => {
  const message = await requestMessage({ timestamp: "1000", method: "GET", path: "/api/schedules", body: new Uint8Array() })
  const hex = [...message].map(byte => byte.toString(16).padStart(2, "0")).join("")
  expect(hex).toBe(
    "00000017653265652d7363686564756c652d61646a7573742f7632" +
    "0000000772657175657374000000043130303000000003474554" +
    "0000000e2f6170692f7363686564756c657300000020" +
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  )
})

test("API §2.1 checks declared and received byte limits", async () => {
  expect(exceedsBodyLimit(98304)).toBe(false)
  expect(exceedsBodyLimit(98305)).toBe(true)
  expect(await readBody(new Request("http://localhost", { method: "POST", body: new Uint8Array(98304) }))).toHaveLength(98304)
  for (const request of [
    new Request("http://localhost", { method: "POST", body: new Uint8Array(98305) }),
    new Request("http://localhost", { method: "POST", headers: { "Content-Length": "98305" }, body: "a" }),
  ]) await expect(readBody(request)).rejects.toMatchObject({ code: "payload_too_large" })
})

test("暗号仕様 §9.2–3 canonical headers and 300-second boundary", () => {
  expect(parseAuth(new Headers(auth))).toEqual({ timestamp: "1000", signature: auth["X-Auth-Signature"] })
  expect(() => parseAuth(new Headers({ ...auth, "X-Auth-Timestamp": "01000" }))).toThrow(ApiError)
  expect(() => parseAuth(new Headers({ ...auth, "X-Auth-Signature": "A".repeat(4497) + "B" }))).toThrow(ApiError)
  for (const now of [700, 1300]) expect(() => validateTimestamp("1000", now)).not.toThrow()
  for (const now of [699, 1301]) expect(() => validateTimestamp("1000", now)).toThrow(ApiError)
})

test("API §4.0 checks media, time, JSON, signature before consuming a token", async () => {
  const key = vi.fn(() => ({ mlDsa65: "", ed25519: "" }))
  const verify = vi.fn(() => false)
  const turnstile = vi.fn()
  const perform = vi.fn()
  const options = { schema: deleteScheduleSchema, action: "schedule-delete" as const, key, verify, turnstile, perform, now: () => 1000 }
  const request = (type: string, body: string, headers = auth) => new Request("http://localhost/api/schedules/a/manage", { method: "DELETE", body, headers: { "Content-Type": type, ...headers } })
  await expect(runPipeline(request("text/plain", ""), options)).rejects.toMatchObject({ code: "unsupported_media_type" })
  await expect(runPipeline(request("application/json", "!", { ...auth, "X-Auth-Timestamp": "699" }), options)).rejects.toMatchObject({ code: "auth_expired", serverTime: 1000 })
  await expect(runPipeline(request("application/json", "!"), options)).rejects.toMatchObject({ code: "invalid_json" })
  expect(key).not.toHaveBeenCalled()
  await expect(runPipeline(request("application/json", '{"turnstileToken":"t"}'), options)).rejects.toMatchObject({ code: "auth_invalid" })
  expect(verify).toHaveBeenCalledOnce()
  expect(turnstile).not.toHaveBeenCalled()
  expect(perform).not.toHaveBeenCalled()
})

test("API §8 checks action, hostname, duplicate and upstream errors", async () => {
  const good = { success: true, action: "answer", hostname: "LOCALHOST" }
  expect(assessSiteverify(good, "answer", "remote.test, localhost ")).toBe(true)
  expect(assessSiteverify(good, "create", "localhost")).toBe(false)
  expect(assessSiteverify(good, "answer", "*.localhost")).toBe(false)
  expect(assessSiteverify({ ...good, success: false, "error-codes": ["timeout-or-duplicate"] }, "answer", "localhost")).toBe(false)
  const env = { TURNSTILE_ALLOWED_HOSTNAMES: "localhost", TURNSTILE_SECRET_KEY: "test", TURNSTILE_SITEVERIFY_URL: "https://mock.test/siteverify" }
  const fetcher = vi.fn(() => Promise.resolve(Response.json(good)))
  await expect(verifyTurnstile(env, "token", "answer", "192.0.2.1", fetcher)).resolves.toBeUndefined()
  expect(fetcher).toHaveBeenCalledWith(env.TURNSTILE_SITEVERIFY_URL, expect.objectContaining({ redirect: "manual" }))
  await expect(verifyTurnstile(env, "token", "answer", null,
    () => Promise.resolve(Response.redirect("https://mock.test/redirected")),
  )).rejects.toMatchObject({ code: "turnstile_unavailable" })
  await expect(verifyTurnstile(env, "token", "answer", null, () => Promise.resolve(new Response(null, { status: 500 })))).rejects.toMatchObject({ code: "turnstile_unavailable" })
  await expect(verifyTurnstile(env, "token", "answer", null, () => Promise.reject(new Error()))).rejects.toMatchObject({ code: "turnstile_unavailable" })
})

describe("API §6 atomic snapshot classifications", () => {
  for (const existingScheduleId of [null, "id"]) for (const currentVersion of [null, 1, 2]) for (const responseCount of [199, 200]) {
    const expected = existingScheduleId ? "already_exists" : currentVersion === null ? "not_found"
      : currentVersion !== 2 ? "form_version_mismatch" : responseCount === 200 ? "response_limit_reached" : "internal_error"
    test(`W2 snapshot: ${existingScheduleId}/${currentVersion}/${responseCount}`, () => {
      expect(classifyCreateResponse({ existingScheduleId, currentVersion, responseCount }, 2)).toBe(expected)
    })
  }
  const desired = { formVersion: 3, iv: "a", ciphertext: "b", signature: "c" }
  test.each([
    [undefined, false, "not_found"], [desired, true, null], [desired, false, null],
    [{ ...desired, iv: "d" }, true, "schedule_locked"], [{ ...desired, ciphertext: "e" }, false, "form_version_mismatch"],
    [{ ...desired, signature: "z" }, false, "form_version_mismatch"],
    [{ ...desired, formVersion: 2 }, false, "internal_error"],
  ] as const)("W4 compares all fields and prioritizes lock", (saved, locked, expected) => {
    expect(classifyUpdateForm(saved, locked, desired)).toBe(expected)
  })
  test.each([[undefined, "not_found"], [2, "form_version_mismatch"], [3, "internal_error"]] as const)("W3 snapshot %j", (version, expected) => {
    expect(classifyUpdateResponse(version, 3)).toBe(expected)
  })
})
