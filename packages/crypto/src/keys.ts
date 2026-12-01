import type { OrganizerPublicKey, SigningPublicKey } from "@sa/shared"
import { decodeBase64url, encodeBase64url, frame, requireLength, sha256 } from "./encoding"
import type { Bytes } from "./encoding"
import { hkdf } from "./kdf"
import { signingKeygen } from "./primitives/signature"
import { xwingKeygen } from "./primitives/xwing"

export async function computeScheduleId(key: OrganizerPublicKey): Promise<string> {
  return encodeBase64url(await sha256(frame("schedule-id", requireLength(decodeBase64url(key.xWing), 1216),
    requireLength(decodeBase64url(key.mlDsa65), 1952), requireLength(decodeBase64url(key.ed25519), 32))))
}

export async function computeResponseId(key: SigningPublicKey): Promise<string> {
  return encodeBase64url(await sha256(frame("response-id",
    requireLength(decodeBase64url(key.mlDsa65), 1952), requireLength(decodeBase64url(key.ed25519), 32))))
}

export async function deriveOrganizer(seed: Bytes) {
  requireLength(seed, 32)
  const [xwingSeed, mlDsa, ed, formKey] = await Promise.all([
    hkdf(seed, "master/x-wing-seed"), hkdf(seed, "master/ml-dsa-65-seed"),
    hkdf(seed, "master/ed25519-seed"), hkdf(seed, "master/form-key"),
  ])
  const xwing = xwingKeygen(xwingSeed)
  const signer = signingKeygen(mlDsa, ed)
  const publicKey = { xWing: encodeBase64url(xwing.publicKey), ...signer.publicKey }
  return { publicKey, signingKey: signer.signingKey, xwingSecretKey: xwing.secretKey, formKey, scheduleId: await computeScheduleId(publicKey) }
}

export async function deriveRespondent(seed: Bytes) {
  requireLength(seed, 32)
  const [mlDsa, ed, responseKey] = await Promise.all([
    hkdf(seed, "response/ml-dsa-65-seed"), hkdf(seed, "response/ed25519-seed"), hkdf(seed, "response/response-key"),
  ])
  const signer = signingKeygen(mlDsa, ed)
  return { ...signer, responseKey, responseId: await computeResponseId(signer.publicKey) }
}

export type Organizer = Awaited<ReturnType<typeof deriveOrganizer>>
export type Respondent = Awaited<ReturnType<typeof deriveRespondent>>
