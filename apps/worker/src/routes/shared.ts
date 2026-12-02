import {
  computeSharedResponseId, computeSharedScheduleId, decodeSeed, deriveJoinVerifier,
  deriveSharedDeleteVerifier, deriveSharedEditVerifier,
} from "@sa/crypto"
import type { Bytes } from "@sa/crypto"
import {
  createSharedResponseSchema, createSharedScheduleSchema, deleteSharedScheduleSchema,
  TURNSTILE_ACTIONS, updateSharedResponseSchema,
} from "@sa/shared"
import type { ApiApp } from "../index"
import { ApiError, found, requireWrite } from "../http/errors"
import { requireResponseId, requireScheduleId } from "../http/path"
import { runPipeline } from "../pipeline"

const base = "/api/shared"
const board = `${base}/:scheduleId`
const collection = `${board}/responses`
const item = `${collection}/:responseId`

async function checkToken(token: string | undefined, verifier: string, derive: (token: Bytes) => Promise<string>) {
  if (token === undefined) throw new ApiError("auth_invalid")
  let bytes: Bytes
  try {
    bytes = decodeSeed(token)
  } catch {
    throw new ApiError("auth_invalid")
  }
  if (await derive(bytes) !== verifier) throw new ApiError("auth_invalid")
}

export function registerSharedRoutes(app: ApiApp) {
  app.get(board, requireScheduleId, async c => {
    const scheduleId = c.req.param("scheduleId")
    const { shared } = c.var.services
    const verifier = found(await shared.readJoinVerifier(scheduleId))
    await checkToken(c.req.header("X-Schedule-Token"), verifier, deriveJoinVerifier)
    return c.json(found(await shared.readBoard(scheduleId)))
  })

  app.post(base, c => {
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: createSharedScheduleSchema, action: TURNSTILE_ACTIONS.W1,
      auth: {
        kind: "token",
        async check({ schedule }) {
          if (await computeSharedScheduleId(schedule) !== schedule.scheduleId) throw new ApiError("invalid_request")
        },
      },
      async perform({ schedule }) {
        requireWrite(await services.shared.createSchedule(schedule, services.isoNow()))
        return c.json({ scheduleId: schedule.scheduleId }, 201)
      },
    })
  })

  app.post(collection, requireScheduleId, c => {
    const scheduleId = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: createSharedResponseSchema, action: TURNSTILE_ACTIONS.W2,
      auth: {
        kind: "token",
        async check({ joinToken, editVerifier, response }) {
          const verifier = found(await services.shared.readJoinVerifier(scheduleId))
          await checkToken(joinToken, verifier, deriveJoinVerifier)
          if (await computeSharedResponseId(editVerifier) !== response.responseId) throw new ApiError("invalid_request")
        },
      },
      async perform({ response, editVerifier }) {
        requireWrite(await services.shared.createResponse(scheduleId, response, editVerifier, services.isoNow()))
        return c.json({ responseId: response.responseId }, 201)
      },
    })
  })

  app.put(item, requireScheduleId, requireResponseId, c => {
    const { scheduleId, responseId } = c.req.param()
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: updateSharedResponseSchema.refine(({ response }) => response.responseId === responseId),
      action: TURNSTILE_ACTIONS.W3,
      auth: {
        kind: "token",
        async check({ editToken }) {
          const verifier = found(await services.shared.readEditVerifier(scheduleId, responseId))
          await checkToken(editToken, verifier, deriveSharedEditVerifier)
        },
      },
      async perform({ response }) {
        requireWrite(await services.shared.updateResponse(scheduleId, response))
        return c.json({ responseId })
      },
    })
  })

  app.delete(board, requireScheduleId, c => {
    const scheduleId = c.req.param("scheduleId")
    const services = c.var.services
    return runPipeline(c.req.raw, {
      ...services, schema: deleteSharedScheduleSchema, action: TURNSTILE_ACTIONS.W5,
      auth: {
        kind: "token",
        async check({ deleteToken }) {
          const verifier = found(await services.shared.readDeleteVerifier(scheduleId))
          await checkToken(deleteToken, verifier, deriveSharedDeleteVerifier)
        },
      },
      async perform() {
        requireWrite(await services.shared.deleteSchedule(scheduleId, services.isoNow()))
        return c.json({})
      },
    })
  })
}
