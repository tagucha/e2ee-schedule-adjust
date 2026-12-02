import { expect, test } from "vitest"
import { createResponse, createSchedule, deriveJoinToken, deriveOrganizer, deriveRespondent, encodeBase64url, randomSeed } from "@sa/crypto"
import type { FormDefinition } from "@sa/shared"
import { createMockApi } from "./mockApi"

test("W2 reports an existing response before a form version mismatch", async () => {
  const mock = createMockApi()
  const form: FormDefinition = {
    title: "Schedule", mode: "allday", dates: ["2030-08-01"], weekdays: [], times: [],
    disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
  }
  const organizer = await deriveOrganizer(randomSeed())
  const respondent = await deriveRespondent(randomSeed())
  const schedule = await createSchedule(organizer, form, 2)
  const response = await createResponse(schedule.scheduleId, schedule.organizerPublicKey.xWing, respondent,
    form, 1, { name: "Guest", answers: ["yes"] })
  mock.seed(schedule, [response])
  const result = await mock.api.w2(schedule.scheduleId, response, "mock", encodeBase64url(await deriveJoinToken(organizer.formKey, schedule.scheduleId)), respondent.signingKey)
  expect(result).toEqual({ ok: false, status: 409, code: "already_exists" })
})
