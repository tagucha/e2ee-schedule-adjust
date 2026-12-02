import { expect } from "@playwright/test"
import type { APIRequestContext } from "@playwright/test"
import { createSchedule, createResponse, deriveJoinToken, deriveOrganizer, deriveRespondent, encodeBase64url, randomSeed, signRequest, utf8 } from "@sa/crypto"
import type { FormDefinition } from "@sa/shared"

export const definition: FormDefinition = {
  title: "Secret fixture", mode: "allday", dates: ["2026-12-01"], weekdays: [], times: [], disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
export const root = "/api/schedules"
export const proof = (action: string) => `mock.${action}.${crypto.randomUUID()}`

export async function signed(request: APIRequestContext, method: string, path: string, data: unknown,
  key: Parameters<typeof signRequest>[1], timestamp = Math.floor(Date.now() / 1000),
) {
  const body = data === undefined ? undefined : JSON.stringify(data)
  const headers = await signRequest({ method, path, body: utf8(body ?? ""), timestamp: String(timestamp) }, key)
  return request.fetch(path, { method, data: body, headers: { ...headers, ...(body ? { "Content-Type": "application/json" } : {}) } })
}

export async function fixture(request: APIRequestContext, form = definition) {
  const seed = randomSeed()
  const organizer = await deriveOrganizer(seed)
  const schedule = await createSchedule(organizer, form, 1)
  const response = await signed(request, "POST", root, { schedule, turnstileToken: proof("create") }, organizer.signingKey)
  expect(response.status()).toBe(201)
  const id = organizer.scheduleId
  const path = root + "/" + id
  const admin = `/${id}/edit#${encodeBase64url(seed)}`
  const answer = `/${id}/answer#${encodeBase64url(organizer.formKey)}`
  const joinToken = encodeBase64url(await deriveJoinToken(organizer.formKey, id))
  return { id, path, admin, answer, organizer, schedule, joinToken }
}

export async function responseFixture(f: Awaited<ReturnType<typeof fixture>>, name = "Fixture") {
  const respondent = await deriveRespondent(randomSeed())
  const response = await createResponse(f.id, f.organizer.publicKey.xWing, respondent, definition, 1, { name, answers: ["yes"] })
  return { respondent, response }
}
