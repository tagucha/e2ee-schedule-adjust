import { computeResponseId, equalSigningKeys } from "@sa/crypto"
import { TURNSTILE_ACTIONS, writeResponseSchema } from "@sa/shared"
import type { ApiApp } from "../index"
import { ApiError, found, requireWrite } from "../http/errors"
import { requireScheduleId, requireResponseId } from "../http/path"
import { runPipeline } from "../pipeline"

const collection = "/api/schedules/:scheduleId/responses"
const item = "/api/schedules/:scheduleId/responses/:responseId"

export function registerResponseRoutes(app: ApiApp) {
  app.get(item, requireScheduleId, requireResponseId, async c => {
    const { scheduleId, responseId } = c.req.param()
    return c.json(found(await c.var.services.responses.read(scheduleId, responseId)))
  })
  app.post(collection, requireScheduleId, c => {
    const scheduleId = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: writeResponseSchema, action: TURNSTILE_ACTIONS.W2,
      async key({ response }) {
        if (await computeResponseId(response.respondentPublicKey) !== response.responseId) throw new ApiError("invalid_request")
        return response.respondentPublicKey
      },
      async perform({ response }) {
        requireWrite(await services.responses.create(scheduleId, response, services.isoNow()))
        return c.json({ responseId: response.responseId }, 201)
      },
    })
  })
  app.put(item, requireScheduleId, requireResponseId, c => {
    const { scheduleId, responseId } = c.req.param()
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: writeResponseSchema.refine(({ response }) => response.responseId === responseId),
      action: TURNSTILE_ACTIONS.W3,
      async key({ response }) {
        const stored = found(await services.responses.read(scheduleId, responseId))
        if (!equalSigningKeys(stored.respondentPublicKey, response.respondentPublicKey)) throw new ApiError("invalid_request")
        return stored.respondentPublicKey
      },
      async perform({ response }) {
        requireWrite(await services.responses.update(scheduleId, response, services.isoNow()))
        return c.json({ responseId })
      },
    })
  })
}
