import { base64urlnopad } from "@scure/base"
import { decodeCanonicalBase64url, MAX_FORM_VERSION } from "@sa/shared"

export type Bytes = Uint8Array<ArrayBuffer>
export const PROTOCOL = "e2ee-schedule-adjust/v1"
export const utf8 = (text: string) => new TextEncoder().encode(text)
export const encodeBase64url = (bytes: Uint8Array) => base64urlnopad.encode(bytes)
export const decodeBase64url = decodeCanonicalBase64url
export const randomSeed = () => crypto.getRandomValues(new Uint8Array(32))

export function requireLength<T extends Uint8Array>(bytes: T, size: number): T {
  if (bytes.length !== size) throw new RangeError("Invalid byte length")
  return bytes
}

export function decodeSeed(text: string): Bytes {
  if (text.length !== 43) throw new RangeError("Invalid seed length")
  return requireLength(decodeBase64url(text), 32)
}

export function u32be(value: number): Bytes {
  if (!Number.isInteger(value) || value < 0 || value > MAX_FORM_VERSION) throw new RangeError("Invalid uint32")
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value)
  return bytes
}

export function encodeFields(...fields: Uint8Array[]): Bytes {
  const encoded = new Uint8Array(fields.reduce((size, field) => size + 4 + field.length, 0))
  let offset = 0
  for (const field of fields) {
    encoded.set(u32be(field.length), offset)
    encoded.set(field, offset + 4)
    offset += 4 + field.length
  }
  return encoded
}

export function frame(label: string, ...fields: (Uint8Array | string)[]): Bytes {
  return encodeFields(utf8(PROTOCOL), utf8(label), ...fields.map(field => typeof field === "string" ? utf8(field) : field))
}

export async function sha256(bytes: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))
}
