import { computeResponseId, computeSharedResponseId, computeSharedScheduleId, deriveSharedDeleteVerifier, deriveSharedEditVerifier, computeScheduleId, decodeBase64url, deriveJoinVerifier, utf8, verifyRequest } from "@sa/crypto"
import { API_ERROR_STATUS, createSharedScheduleSchema, createSharedResponseSchema, updateSharedResponseSchema, deleteSharedScheduleSchema, MAX_RESPONSES, createScheduleSchema, createResponseSchema, deleteScheduleSchema, updateScheduleSchema, updateResponseSchema } from "@sa/shared"
import type { ApiErrorCode, ResponseRecord, ScheduleRecord, SharedScheduleRecord, SharedResponseRecord } from "@sa/shared"
import { createClient } from "../api/client"

type Route = "R1" | "R2" | "M1" | "W1" | "W2" | "W3" | "W4" | "W5" | "SR1" | "SW1" | "SW2" | "SW3" | "SW5"
type Fault = ApiErrorCode | "offline" | Response
const failure = (code: ApiErrorCode) => Response.json({ error: { code } }, { status: API_ERROR_STATUS[code] })

export function createMockApi() {
  const schedules = new Map<string, ScheduleRecord>()
  const answers = new Map<string, Map<string, ResponseRecord>>()
  const shared = new Map<string, { schedule: SharedScheduleRecord; responses: Map<string, { response: SharedResponseRecord; editVerifier: string }> }>()
  const faults = new Map<Route, Fault[]>()
  const verify = (init: RequestInit, path: string, key: Parameters<typeof verifyRequest>[2]) => {
    const headers = new Headers(init.headers)
    return verifyRequest({
      timestamp: headers.get("X-Auth-Timestamp") ?? "",
      method: init.method ?? "",
      path,
      body: utf8(typeof init.body === "string" ? init.body : ""),
    }, headers.get("X-Auth-Signature") ?? "", key)
  }
  async function sharedRequest(route: Route, id: string, responseId: string, init: RequestInit, data: unknown) {
    if (route === "SW1") {
      const parsed = createSharedScheduleSchema.safeParse(data)
      if (!parsed.success) return failure("invalid_request")
      const { schedule } = parsed.data
      if (await computeSharedScheduleId(schedule) !== schedule.scheduleId) return failure("invalid_request")
      if (shared.has(schedule.scheduleId)) return failure("already_exists")
      shared.set(schedule.scheduleId, { schedule, responses: new Map() })
      return Response.json({ scheduleId: schedule.scheduleId }, { status: 201 })
    }
    const board = shared.get(id)
    if (!board) return failure("not_found")
    const { schedule, responses } = board
    if (route === "SR1") {
      const token = new Headers(init.headers).get("X-Schedule-Token")
      if (!token || await deriveJoinVerifier(decodeBase64url(token)) !== schedule.joinVerifier) return failure("auth_invalid")
      return Response.json({ schedule, responses: [...responses.values()].map(entry => entry.response) })
    }
    if (route === "SW2") {
      const parsed = createSharedResponseSchema.safeParse(data)
      if (!parsed.success) return failure("invalid_request")
      const { response, joinToken, editVerifier } = parsed.data
      if (!joinToken || await deriveJoinVerifier(decodeBase64url(joinToken)) !== schedule.joinVerifier) return failure("auth_invalid")
      if (await computeSharedResponseId(editVerifier) !== response.responseId) return failure("invalid_request")
      if (responses.has(response.responseId)) return failure("already_exists")
      if (responses.size >= MAX_RESPONSES) return failure("response_limit_reached")
      responses.set(response.responseId, { response, editVerifier })
      return Response.json({ responseId: response.responseId }, { status: 201 })
    }
    if (route === "SW3") {
      const parsed = updateSharedResponseSchema.safeParse(data)
      if (!parsed.success || parsed.data.response.responseId !== responseId) return failure("invalid_request")
      const previous = responses.get(responseId)
      if (!previous) return failure("not_found")
      if (!parsed.data.editToken || await deriveSharedEditVerifier(decodeBase64url(parsed.data.editToken)) !== previous.editVerifier) return failure("auth_invalid")
      responses.set(responseId, { ...previous, response: parsed.data.response })
      return Response.json({ responseId })
    }
    const parsed = deleteSharedScheduleSchema.safeParse(data)
    if (!parsed.success) return failure("invalid_request")
    if (!parsed.data.deleteToken || await deriveSharedDeleteVerifier(decodeBase64url(parsed.data.deleteToken)) !== schedule.deleteVerifier) return failure("auth_invalid")
    shared.delete(id)
    return Response.json({})
  }

  const api = createClient(async (input, init = {}) => {
    const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : new URL(input.url).pathname
    const [, , resource, id, section, responseId] = path.split("/")
    const method = init.method
    const route: Route = resource === "shared" ? !id ? "SW1" : method === "DELETE" ? "SW5" : method === "POST" ? "SW2" : method === "PUT" ? "SW3" : "SR1"
      : !id ? "W1" : section === "manage"
      ? method === "DELETE" ? "W5" : method === "PATCH" ? "W4" : "M1"
      : section === "responses" ? method === "POST" ? "W2" : method === "PUT" ? "W3" : "R2" : "R1"
    const fault = faults.get(route)?.shift()
    if (fault === "offline") throw new TypeError("Mock network unavailable")
    if (fault) return fault instanceof Response ? fault : failure(fault)
    const data: unknown = typeof init.body === "string" ? JSON.parse(init.body) : undefined
    if (resource === "shared") return sharedRequest(route, id, responseId, init, data)
    if (route === "W1") {
      const parsed = createScheduleSchema.safeParse(data)
      if (!parsed.success) return failure("invalid_request")
      const { schedule } = parsed.data
      if (await computeScheduleId(schedule.organizerPublicKey) !== schedule.scheduleId) return failure("invalid_request")
      if (!await verify(init, path, schedule.organizerPublicKey)) return failure("auth_invalid")
      if (schedules.has(schedule.scheduleId)) return failure("already_exists")
      schedules.set(schedule.scheduleId, schedule)
      answers.set(schedule.scheduleId, new Map())
      return Response.json({ scheduleId: schedule.scheduleId }, { status: 201 })
    }
    const schedule = schedules.get(id)
    const responses = answers.get(id)
    if (!schedule || !responses) return failure("not_found")
    const previous = responses.get(responseId)
    if (route === "R1") return Response.json(schedule)
    if (route === "R2") return previous ? Response.json(previous) : failure("not_found")
    if (route === "W2" || route === "W3") {
      const create = route === "W2" ? createResponseSchema.safeParse(data) : undefined
      const parsed = create ?? updateResponseSchema.safeParse(data)
      if (!parsed.success) return failure("invalid_request")
      if (create?.success && await deriveJoinVerifier(decodeBase64url(create.data.joinToken)) !== schedule.joinVerifier) return failure("auth_invalid")
      const { response } = parsed.data
      if (await computeResponseId(response.respondentPublicKey) !== response.responseId) return failure("invalid_request")
      if (route === "W3" && (!previous || response.responseId !== responseId)) return failure("not_found")
      if (!await verify(init, path, previous?.respondentPublicKey ?? response.respondentPublicKey)) return failure("auth_invalid")
      if (route === "W2" && responses.has(response.responseId)) return failure("already_exists")
      if (response.formVersion !== schedules.get(id)?.form.formVersion) return failure("form_version_mismatch")
      if (route === "W2" && responses.size >= MAX_RESPONSES) return failure("response_limit_reached")
      responses.set(response.responseId, response)
      return Response.json({ responseId: response.responseId }, { status: route === "W2" ? 201 : 200 })
    }
    if (!await verify(init, path, schedule.organizerPublicKey)) return failure("auth_invalid")
    if (route === "M1") return Response.json({ schedule, responses: [...responses.values()] })
    if (route === "W4") {
      const parsed = updateScheduleSchema.safeParse(data)
      if (!parsed.success) return failure("invalid_request")
      if (responses.size) return failure("schedule_locked")
      const { form } = parsed.data
      if (form.formVersion !== (schedules.get(id)?.form.formVersion ?? 0) + 1) return failure("form_version_mismatch")
      schedules.set(id, { ...schedule, form })
      return Response.json({ formVersion: form.formVersion })
    }
    if (!deleteScheduleSchema.safeParse(data).success) return failure("invalid_request")
    schedules.delete(id)
    answers.delete(id)
    return Response.json({})
  })
  return {
    api,
    seed(schedule: ScheduleRecord, responses: ResponseRecord[] = []) {
      schedules.set(schedule.scheduleId, schedule)
      answers.set(schedule.scheduleId, new Map(responses.map(response => [response.responseId, response])))
    },
    seedShared(schedule: SharedScheduleRecord, entries: { response: SharedResponseRecord; editVerifier: string }[] = []) {
      shared.set(schedule.scheduleId, { schedule, responses: new Map(entries.map(entry => [entry.response.responseId, entry])) })
    },
    fail(route: Route, ...errors: Fault[]) {
      faults.set(route, errors)
    },
  }
}
