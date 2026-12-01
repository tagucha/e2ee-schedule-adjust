import type { SigningPublicKey } from "@sa/shared"
import { decodeBase64url, encodeBase64url, frame, sha256 } from "./encoding"
import type { Bytes } from "./encoding"
import { hybridSign, hybridVerify } from "./primitives/signature"
import type { SigningKey } from "./primitives/signature"

export type SignedRequest = { timestamp: string; method: string; path: string; body: Bytes }

export async function requestMessage({ timestamp, method, path, body }: SignedRequest): Promise<Bytes> {
  return frame("request", timestamp, method, path, await sha256(body))
}

export async function signRequest(request: SignedRequest, key: SigningKey) {
  const signature = hybridSign("request", await requestMessage(request), key)
  return { "X-Auth-Timestamp": request.timestamp, "X-Auth-Signature": encodeBase64url(signature) }
}

export async function verifyRequest(request: SignedRequest, signature: string, key: SigningPublicKey): Promise<boolean> {
  try {
    return hybridVerify("request", await requestMessage(request), decodeBase64url(signature), key)
  } catch {
    return false
  }
}
