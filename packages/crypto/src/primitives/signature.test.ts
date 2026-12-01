import { ed25519 } from "@noble/curves/ed25519.js"
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"
import { expect, test } from "vitest"
import { encodeBase64url, frame } from "../encoding"
import { hybridSign, hybridVerify, signingKeygen } from "./signature"

const { publicKey, signingKey } = signingKeygen(new Uint8Array(32), new Uint8Array(32))
const message = new Uint8Array([1])

test("§4 separates labels and rejects ML-DSA without context", () => {
  const signed = hybridSign("form", message, signingKey)
  expect(hybridVerify("request", message, signed, publicKey)).toBe(false)
  const signedWithoutContext = ml_dsa65.sign(frame("composite-signature", "form", message), signingKey.mlDsa65)
  signed.set(signedWithoutContext)
  expect(hybridVerify("form", message, signed, publicKey)).toBe(false)
})

test("§4.3 rejects a noncanonical Ed25519 point that ZIP215 accepts", () => {
  // The encoded y-coordinate p + 1 represents the identity modulo p.
  const noncanonical = new Uint8Array(32).fill(255)
  noncanonical[0] = 238
  noncanonical[31] = 127
  const edSignature = new Uint8Array(64)
  edSignature[0] = 1
  const signed = hybridSign("form", message, signingKey)
  signed.set(edSignature, 3309)
  expect(ed25519.verify(edSignature, frame("composite-signature", "form", message), noncanonical, { zip215: true })).toBe(true)
  expect(hybridVerify("form", message, signed, { ...publicKey, ed25519: encodeBase64url(noncanonical) })).toBe(false)
})
