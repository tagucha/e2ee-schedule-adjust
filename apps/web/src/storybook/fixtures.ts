import { createResponse, createSchedule, deriveOrganizer, deriveRespondent, encodeBase64url, randomSeed } from "@sa/crypto"
import type { FormDefinition } from "@sa/shared"
import { initialForm } from "../components/ScheduleEditor"
import { buildUrl } from "../keys/vault"
import { blankAnswer } from "../schedule/grid"
import { createScenario } from "./runtime"

export const day = "2030-08-01"
export const definition: FormDefinition = {
  ...initialForm, title: "Schedule fixture", dates: [day], times: [{ startMinutes: 540, endMinutes: 600 }, { startMinutes: 600, endMinutes: 630 }],
  disabledIndexes: [1],
}

export async function fixture({ form = definition, answered = false }: { form?: FormDefinition; answered?: boolean } = {}) {
  const scenario = createScenario()
  const seed = randomSeed()
  const organizer = await deriveOrganizer(seed)
  const schedule = await createSchedule(organizer, form, 1)
  const id = schedule.scheduleId
  const responseSeed = randomSeed()
  const respondent = await deriveRespondent(responseSeed)
  const response = await createResponse(id, schedule.organizerPublicKey.xWing, respondent, form, 1, { ...blankAnswer(form), name: "Guest" })
  scenario.seed(schedule, answered ? [response] : [])
  const origin = scenario.navigation.origin
  const key = encodeBase64url(organizer.formKey)
  return {
    scenario, organizer, id, schedule, response, form,
    admin: buildUrl(origin, id, "edit", [encodeBase64url(seed)]),
    answer: buildUrl(origin, id, "answer", [key]),
    edit: buildUrl(origin, id, "answer", [key, encodeBase64url(responseSeed)]),
  }
}
