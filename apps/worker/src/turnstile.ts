export type TurnstileEnv = {
  TURNSTILE_ALLOWED_HOSTNAMES: string
  TURNSTILE_SECRET_KEY: string
}

import { ApiError } from "./http/errors"

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
const TESTING_SECRET = "1x0000000000000000000000000000000AA"

export function assessSiteverify(reply: unknown, action: string, allowedHostnames: string, testingSecret: boolean): boolean {
  if (typeof reply !== "object" || reply === null
    || !("success" in reply) || reply.success !== true
    || !("hostname" in reply) || typeof reply.hostname !== "string" || !reply.hostname) return false
  const actionMatches = "action" in reply ? reply.action === action : testingSecret
  if (!actionMatches) return false
  const hostname = reply.hostname.toLowerCase()
  return allowedHostnames.split(",").some(allowed => allowed.trim().toLowerCase() === hostname)
}

export async function verifyTurnstile(env: TurnstileEnv, token: string, action: string, remoteIp: string | null, fetcher: typeof fetch = fetch) {
  const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: token })
  if (remoteIp) body.set("remoteip", remoteIp)
  let data: unknown
  try {
    const reply = await fetcher(SITEVERIFY_URL, { method: "POST", body, redirect: "manual", signal: AbortSignal.timeout(5000) })
    if (reply.status >= 500 || (reply.status >= 300 && reply.status < 400)) throw new Error("Siteverify unavailable")
    if (reply.ok) data = await reply.json()
  } catch {
    throw new ApiError("turnstile_unavailable")
  }
  if (!assessSiteverify(data, action, env.TURNSTILE_ALLOWED_HOSTNAMES, env.TURNSTILE_SECRET_KEY === TESTING_SECRET)) throw new ApiError("turnstile_failed")
}
