import { PROTOCOL, frame, utf8 } from "./encoding"
import type { Bytes } from "./encoding"
import { hkdfSha256 } from "./primitives/long-hkdf"

export async function hkdf(input: Bytes, label: string, ...fields: (Uint8Array | string)[]): Promise<Bytes> {
  const salt = utf8(PROTOCOL)
  const info = frame(label, ...fields)
  // Node Web Crypto caps HKDF info at 1024 bytes. Preserve the protocol bytes.
  if (info.length > 1024) return hkdfSha256(input, salt, info)
  const ikm = await crypto.subtle.importKey("raw", input, "HKDF", false, ["deriveBits"])
  return new Uint8Array(await crypto.subtle.deriveBits({
    name: "HKDF", hash: "SHA-256", salt, info,
  }, ikm, 256))
}
