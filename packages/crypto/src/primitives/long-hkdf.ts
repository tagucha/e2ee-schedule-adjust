import { hkdf } from "@noble/hashes/hkdf.js"
import { sha256 } from "@noble/hashes/sha2.js"

export function hkdfSha256(input: Uint8Array, salt: Uint8Array, info: Uint8Array) {
  return hkdf(sha256, input, salt, info, 32)
}
