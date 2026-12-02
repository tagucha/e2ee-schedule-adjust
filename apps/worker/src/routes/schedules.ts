import { computeScheduleId } from "@sa/crypto"
import { createScheduleSchema, TURNSTILE_ACTIONS } from "@sa/shared"
import type { ApiApp } from "../index"
import { ApiError, found, requireWrite } from "../http/errors"
import { requireScheduleId } from "../http/path"
import { runPipeline } from "../pipeline"

export function registerScheduleRoutes(app: ApiApp) {
  app.get("/api/schedules/:scheduleId", requireScheduleId, async c =>
    c.json(found(await c.var.services.schedules.read(c.req.param("scheduleId")))),
  )
  app.post("/api/schedules", c => {
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: createScheduleSchema, action: TURNSTILE_ACTIONS.W1,
      auth: {
        kind: "signature",
        async key({ schedule }) {
          if (await computeScheduleId(schedule.organizerPublicKey) !== schedule.scheduleId) throw new ApiError("invalid_request")
          return schedule.organizerPublicKey
        },
      },
      async perform({ schedule }) {
        requireWrite(await services.schedules.create(schedule, services.isoNow()))
        return c.json({ scheduleId: schedule.scheduleId }, 201)
      },
    })
  })
}
