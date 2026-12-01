import { MAX_BODY_BYTES } from "@sa/shared"
import { ApiError } from "./errors"

export function isJson(contentType: string | null): boolean {
  return contentType?.split(";", 1)[0].trim().toLowerCase() === "application/json"
}

export function exceedsBodyLimit(length: number): boolean {
  return length > MAX_BODY_BYTES
}

export async function readBody(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  if (exceedsBodyLimit(Number(request.headers.get("Content-Length")))) throw new ApiError("payload_too_large")
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (exceedsBodyLimit(size)) {
        void reader.cancel().catch(() => undefined)
        throw new ApiError("payload_too_large")
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return body
}

export function parseJson(bytes: Uint8Array<ArrayBuffer>): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
  } catch {
    throw new ApiError("invalid_json")
  }
}
