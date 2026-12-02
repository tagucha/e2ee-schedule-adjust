import { deleteScheduleSchema, TURNSTILE_ACTIONS, updateScheduleSchema } from "@sa/shared"
import type { ApiApp, Services } from "../index"
import { found, requireWrite } from "../http/errors"
import { requireScheduleId } from "../http/path"
import { runPipeline } from "../pipeline"

const path = "/api/schedules/:scheduleId/manage"
const organizerKey = (services: Services, id: string) => async () =>
  found(await services.schedules.readOrganizerKey(id))

export function registerManageRoutes(app: ApiApp) {
  app.get(path, requireScheduleId, c => {
    const id = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, auth: { kind: "signature", key: organizerKey(services, id) },
      async perform() { return c.json(found(await services.schedules.manage(id))) },
    })
  })
  app.patch(path, requireScheduleId, c => {
    const id = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: updateScheduleSchema, action: TURNSTILE_ACTIONS.W4, auth: { kind: "signature", key: organizerKey(services, id) },
      async perform({ form }) {
        requireWrite(await services.schedules.update(id, form))
        return c.json({ formVersion: form.formVersion })
      },
    })
  })
  app.delete(path, requireScheduleId, c => {
    const id = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: deleteScheduleSchema, action: TURNSTILE_ACTIONS.W5, auth: { kind: "signature", key: organizerKey(services, id) },
      async perform() {
        requireWrite(await services.schedules.remove(id))
        return c.json({})
      },
    })
  })
}
