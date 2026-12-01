import { decodeBase64url, encodeBase64url, requireLength } from "./encoding"
import type { Bytes } from "./encoding"

async function aesKey(key: Bytes) {
  return crypto.subtle.importKey("raw", requireLength(key, 32), "AES-GCM", false, ["encrypt", "decrypt"])
}

export async function encrypt(key: Bytes, plaintext: Bytes, aad: Bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({
    name: "AES-GCM", iv, additionalData: aad, tagLength: 128,
  }, await aesKey(key), plaintext)
  return { iv: encodeBase64url(iv), ciphertext: encodeBase64url(new Uint8Array(ciphertext)) }
}

export async function decrypt(key: Bytes, envelope: { iv: string; ciphertext: string }, aad: Bytes): Promise<Bytes> {
  const iv = requireLength(decodeBase64url(envelope.iv), 12)
  return new Uint8Array(await crypto.subtle.decrypt({
    name: "AES-GCM", iv, additionalData: aad, tagLength: 128,
  }, await aesKey(key), decodeBase64url(envelope.ciphertext)))
}
