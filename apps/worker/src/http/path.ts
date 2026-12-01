import { responseIdSchema, scheduleIdSchema } from "@sa/shared"
import type { MiddlewareHandler } from "hono"
import { ApiError } from "./errors"

export function isCanonicalApiPath(url: string): boolean {
  const { pathname } = new URL(url)
  return !url.includes("?") && !pathname.endsWith("/") && !pathname.includes("%")
}

export const requireScheduleId: MiddlewareHandler = async (c, next) => {
  if (!scheduleIdSchema.safeParse(c.req.param("scheduleId")).success) throw new ApiError("not_found")
  await next()
}

export const requireResponseId: MiddlewareHandler = async (c, next) => {
  if (!responseIdSchema.safeParse(c.req.param("responseId")).success) throw new ApiError("not_found")
  await next()
}
