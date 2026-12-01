import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { ed25519 } from "@noble/curves/ed25519.js"
import type { SigningPublicKey } from "@sa/shared"
import { PROTOCOL, decodeBase64url, encodeBase64url, frame, requireLength, utf8 } from "../encoding"
import type { Bytes } from "../encoding"

export type SigningKey = { mlDsa65: Uint8Array; ed25519: Uint8Array }
type Label = "form" | "response" | "request"

export function signingKeygen(mlDsaSeed: Uint8Array, edSeed: Uint8Array) {
  const { publicKey, secretKey } = ml_dsa65.keygen(requireLength(mlDsaSeed, 32))
  return {
    publicKey: {
      mlDsa65: encodeBase64url(requireLength(publicKey, 1952)),
      ed25519: encodeBase64url(requireLength(ed25519.getPublicKey(requireLength(edSeed, 32)), 32)),
    },
    signingKey: { mlDsa65: requireLength(secretKey, 4032), ed25519: edSeed.slice() },
  }
}

export function hybridSign(label: Label, message: Uint8Array, key: SigningKey): Bytes {
  const framed = frame("composite-signature", label, message)
  const signature = new Uint8Array(3373)
  signature.set(requireLength(ml_dsa65.sign(framed, requireLength(key.mlDsa65, 4032), { context: utf8(PROTOCOL) }), 3309))
  signature.set(requireLength(ed25519.sign(framed, requireLength(key.ed25519, 32)), 64), 3309)
  return signature
}

export function hybridVerify(label: Label, message: Uint8Array, signature: Uint8Array, key: SigningPublicKey): boolean {
  if (signature.length !== 3373) return false
  try {
    const framed = frame("composite-signature", label, message)
    return ed25519.verify(signature.subarray(3309), framed, requireLength(decodeBase64url(key.ed25519), 32), { zip215: false })
      && ml_dsa65.verify(signature.subarray(0, 3309), framed, requireLength(decodeBase64url(key.mlDsa65), 1952), { context: utf8(PROTOCOL) })
  } catch {
    return false
  }
}
