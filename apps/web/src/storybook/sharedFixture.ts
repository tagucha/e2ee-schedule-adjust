import { createSharedResponse, createSharedSchedule } from "@sa/crypto"
import { buildUrl } from "../keys/vault"
import { blankAnswer } from "../schedule/grid"
import { definition } from "./fixtures"
import { createScenario } from "./runtime"

export async function sharedFixture({ count = 0, own = false, admin = false, answer = false }: {
  count?: number; own?: boolean; admin?: boolean; answer?: boolean
} = {}) {
  const scenario = createScenario()
  const form = { ...definition, axesSwapped: true }
  const { schedule, shareKey, adminSeed } = await createSharedSchedule(form)
  const id = schedule.scheduleId
  const responses = await Promise.all(Array.from({ length: count }, (_, index) =>
    createSharedResponse(id, shareKey, form, { ...blankAnswer(form), name: `Guest ${index + 1}` })))
  scenario.seedShared(schedule, responses)
  if (own && responses[0]) scenario.newVault().save("shared-response", id, responses[0].editSeed)
  scenario.navigation.assign(buildUrl(scenario.navigation.origin, id, answer ? "shared/answer" : admin ? "shared-admin" : "shared", [admin ? adminSeed : shareKey]))
  return { scenario, id, admin, form }
}
