import type { SignedRequest } from "@sa/crypto"
import type { SigningPublicKey } from "@sa/shared"
import { parseAuth, validateTimestamp } from "./auth/requestSignature"
import { isJson, parseJson, readBody } from "./http/body"
import { ApiError } from "./http/errors"

type Schema<T> = { safeParse(input: unknown): { success: true; data: T } | { success: false } }

type Options<T> = {
  key(value: T): SigningPublicKey | Promise<SigningPublicKey>
  perform(value: T): Response | Promise<Response>
  verify(request: SignedRequest, signature: string, key: SigningPublicKey): boolean | Promise<boolean>
  now(): number
}

type Write<T> = {
  schema: Schema<T>
  action: string
  turnstile(token: string, action: string, ip: string | null): Promise<void>
}

type AuthenticatedInput = TokenInput | undefined
type TokenInput = { turnstileToken: string }

export function runPipeline<T extends TokenInput>(request: Request, options: Write<T> & Options<NoInfer<T>>): Promise<Response>
export function runPipeline(request: Request, options: Options<undefined>): Promise<Response>
export async function runPipeline<T extends AuthenticatedInput>(request: Request, options: Options<T> & Partial<Write<T>>): Promise<Response> {
  // Hono completes route matching before entering this pipeline.
  if (options.schema && !isJson(request.headers.get("Content-Type"))) throw new ApiError("unsupported_media_type")
  const body = options.schema ? await readBody(request) : new Uint8Array()
  const { timestamp, signature } = parseAuth(request.headers)
  validateTimestamp(timestamp, options.now())
  let value: T | undefined
  if (options.schema) {
    const parsed = options.schema.safeParse(parseJson(body))
    if (!parsed.success) throw new ApiError("invalid_request")
    value = parsed.data
  }
  // Both overloads pair their schema and callbacks with the same input type.
  const input = value as T
  const key = await options.key(input)
  const { pathname: path } = new URL(request.url)
  if (!await options.verify({ timestamp, method: request.method, path, body }, signature, key)) throw new ApiError("auth_invalid")
  if (value && options.action && options.turnstile) {
    await options.turnstile(value.turnstileToken, options.action, request.headers.get("CF-Connecting-IP"))
  }
  return options.perform(input)
}
