import { computeResponseId, decodeBase64url, deriveJoinVerifier, equalSigningKeys } from "@sa/crypto"
import { createResponseSchema, TURNSTILE_ACTIONS, updateResponseSchema } from "@sa/shared"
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
      ...services, schema: createResponseSchema, action: TURNSTILE_ACTIONS.W2,
      auth: {
        kind: "signature",
        async key({ joinToken, response }) {
          const verifier = found(await services.schedules.readJoinVerifier(scheduleId))
          if (await deriveJoinVerifier(decodeBase64url(joinToken)) !== verifier) throw new ApiError("auth_invalid")
          if (await computeResponseId(response.respondentPublicKey) !== response.responseId) throw new ApiError("invalid_request")
          return response.respondentPublicKey
        },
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
      ...services, schema: updateResponseSchema.refine(({ response }) => response.responseId === responseId),
      action: TURNSTILE_ACTIONS.W3,
      auth: {
        kind: "signature",
        async key({ response }) {
          const stored = found(await services.responses.readRespondentKey(scheduleId, responseId))
          if (!equalSigningKeys(stored, response.respondentPublicKey)) throw new ApiError("invalid_request")
          return stored
        },
      },
      async perform({ response }) {
        requireWrite(await services.responses.update(scheduleId, response))
        return c.json({ responseId })
      },
    })
  })
}
