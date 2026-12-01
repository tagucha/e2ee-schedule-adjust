import { ml_kem768_x25519 } from "@noble/post-quantum/hybrid.js"
import { requireLength } from "../encoding"

export function xwingKeygen(seed: Uint8Array) {
  const { publicKey, secretKey } = ml_kem768_x25519.keygen(requireLength(seed, 32))
  return { publicKey: requireLength(publicKey, 1216), secretKey: requireLength(secretKey, 32) }
}

export function xwingEncapsulate(publicKey: Uint8Array, randomness?: Uint8Array) {
  const { cipherText, sharedSecret } = ml_kem768_x25519.encapsulate(
    requireLength(publicKey, 1216), randomness && requireLength(randomness, 64),
  )
  return { cipherText: requireLength(cipherText, 1120), sharedSecret: requireLength(sharedSecret, 32) }
}

export function xwingDecapsulate(ciphertext: Uint8Array, secretKey: Uint8Array) {
  return requireLength(ml_kem768_x25519.decapsulate(requireLength(ciphertext, 1120), requireLength(secretKey, 32)), 32)
}
