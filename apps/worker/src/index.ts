import { Hono } from "hono"
import { routePath } from "hono/route"
import { drizzle } from "drizzle-orm/d1"
import { verifyRequest } from "@sa/crypto"
import { ApiError } from "./http/errors"
import { isCanonicalApiPath } from "./http/path"
import { securityHeaders } from "./http/headers"
import { scheduleRepository } from "./db/schedules"
import { sharedRepository } from "./db/shared"
import { registerSharedRoutes } from "./routes/shared"
import { responseRepository } from "./db/responses"
import { verifyTurnstile } from "./turnstile"
import type { TurnstileEnv } from "./turnstile"
import { registerScheduleRoutes } from "./routes/schedules"
import { registerManageRoutes } from "./routes/manage"
import { registerResponseRoutes } from "./routes/responses"

export type Env = TurnstileEnv & { DB: D1Database }

export type Services = {
  schedules: ReturnType<typeof scheduleRepository>
  responses: ReturnType<typeof responseRepository>
  shared: ReturnType<typeof sharedRepository>
  now(): number
  isoNow(): string
  verify: typeof verifyRequest
  turnstile(token: string, action: string, ip: string | null): Promise<void>
}

export type ApiApp = Hono<{ Bindings: Env; Variables: { services: Services } }>

export function createApp({ fetcher = fetch, now = () => Math.floor(Date.now() / 1000) }: {
  fetcher?: typeof fetch; now?: () => number;
} = {}) {
  const app: ApiApp = new Hono()
  app.use("*", async (c, next) => {
    for (const [header, value] of Object.entries(securityHeaders)) c.header(header, value)
    if (c.req.raw.method === "HEAD" || !isCanonicalApiPath(c.req.url)) throw new ApiError("not_found")
    const db = drizzle(c.env.DB)
    c.set("services", {
      schedules: scheduleRepository(db), responses: responseRepository(db), shared: sharedRepository(db),
      now, isoNow: () => new Date(now() * 1000).toISOString(), verify: verifyRequest,
      turnstile: (token, action, ip) => verifyTurnstile(c.env, token, action, ip, fetcher),
    })
    await next()
  })
  app.onError((error, c) => {
    const isApiError = error instanceof ApiError
    const reply = (isApiError ? error : new ApiError("internal_error")).toResponse()
    if (reply.status === 500) {
      console.error({
        event: "api_error",
        method: c.req.method,
        path: routePath(c),
        status: reply.status,
        errorType: isApiError ? error.code : "unexpected",
      })
    }
    return c.newResponse(reply.body, reply)
  })
  app.notFound(() => { throw new ApiError("not_found") })

  registerScheduleRoutes(app)
  registerManageRoutes(app)
  registerResponseRoutes(app)
  registerSharedRoutes(app)
  return app
}

export default createApp()
