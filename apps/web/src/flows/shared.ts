import { useEffect, useState } from "react"
import { computeSharedResponseId, decodeSeed, deriveSharedEditToken, deriveSharedEditVerifier, deriveSharedJoinToken, deriveSharedShareKey, encodeBase64url, openSharedResponse, openSharedSchedule } from "@sa/crypto"
import { sharedScheduleRecordSchema, MAX_RESPONSES, sharedResponseRecordSchema } from "@sa/shared"
import type { FormDefinition, ResponseBody, SharedScheduleRecord } from "@sa/shared"
import type { SharedAnswerPending } from "../pending/pending"
import type { ErrorId } from "../copy/errors"
import { buildUrl, parseFragment } from "../keys/vault"
import { dropFragment, useRuntime } from "../runtime"

type Runtime = ReturnType<typeof useRuntime>
type SharedBoard = {
  record: SharedScheduleRecord
  form: FormDefinition
  shareKey: string
  adminSeed?: string
  joinToken: string
  rawResponses: unknown[]
  responses: ResponseBody[]
  excluded: { decrypt: number; schema: number }
  editSeed?: string
  own?: ResponseBody
  atLimit: boolean
  keySaved: boolean
}

export const editVerifierFor = async (seed: string) => deriveSharedEditVerifier(await deriveSharedEditToken(decodeSeed(seed)))

export async function verifySharedPending(id: string, board: SharedBoard, entry: SharedAnswerPending) {
  const { response, editVerifier } = entry.requestBody
  const verifier = await editVerifierFor(entry.editSeed)
  return verifier === editVerifier && await computeSharedResponseId(verifier) === response.responseId &&
    entry.sourceSchedule.scheduleId === id && (await openSharedResponse(id, response, board.shareKey, board.form)).ok
}

export function matchesSharedPending(responses: unknown[], entry: SharedAnswerPending) {
  const expected = entry.requestBody.response
  return responses.some(raw => {
    const item = sharedResponseRecordSchema.safeParse(raw)
    return item.success && item.data.responseId === expected.responseId &&
      item.data.iv === expected.iv && item.data.ciphertext === expected.ciphertext
  })
}

export function parseBoard(value: unknown) {
  if (!value || typeof value !== "object" || !("schedule" in value) || !("responses" in value)) return
  const schedule = sharedScheduleRecordSchema.safeParse(value.schedule)
  if (schedule.success && Array.isArray(value.responses) && value.responses.length <= MAX_RESPONSES) {
    return { schedule: schedule.data, responses: value.responses as unknown[] }
  }
}

export async function loadSharedBoard(id: string, admin: boolean, answer: boolean, runtime: Runtime, restored?: string): Promise<SharedBoard | { error: ErrorId }> {
  const { api, vault, navigation } = runtime
  const hash = navigation.hash
  const fragment = parseFragment(hash, answer ? "shared/answer" : admin ? "shared-admin" : "shared")
  const kind = admin ? "shared-admin" : "shared"
  const reject = (error: "SA2" | "SA3" | "A2" | "A3") => {
    if (hash && navigation.hash === hash) dropFragment(navigation)
    return { error }
  }
  const key = restored ?? (hash ? fragment?.[0] : vault.get(kind, id))
  if (!key) return hash ? reject(admin ? "SA2" : "A2") : { error: admin ? "SA1" : "A1" }

  let shareKey: string
  let joinToken: string
  try {
    shareKey = admin ? encodeBase64url(await deriveSharedShareKey(decodeSeed(key))) : key
    joinToken = encodeBase64url(await deriveSharedJoinToken(decodeSeed(shareKey)))
  } catch { return reject(admin ? "SA2" : "A2") }

  const result = await api.getSharedBoard(id, joinToken)
  if (!result.ok) {
    if (result.status === 401) return reject(admin ? "SA2" : "A2")
    return { error: result.status === 404 ? "A6" : "A7" }
  }
  const board = parseBoard(result.value)
  if (!board) return reject(admin ? "SA3" : "A3")
  const opened = await openSharedSchedule(id, board.schedule, admin ? { adminSeed: key } : { shareKey })
  if (!opened.ok) return reject(admin ? "SA3" : "A3")

  const fromFragment = restored ? undefined : fragment?.[1]
  const fresh = answer && new URLSearchParams(navigation.search).has("new")
  const editSeed = fresh ? undefined : fromFragment ?? vault.get("shared-response", id) ?? undefined
  const ownId = editSeed ? await editVerifierFor(editSeed).then(computeSharedResponseId).catch(() => undefined) : undefined
  const excluded = { decrypt: 0, schema: 0 }
  const responses: ResponseBody[] = []
  let own: ResponseBody | undefined
  const entries = await Promise.all(board.responses.map(async raw => {
    const parsed = sharedResponseRecordSchema.safeParse(raw)
    return parsed.success ? { id: parsed.data.responseId, opened: await openSharedResponse(id, parsed.data, shareKey, opened.value) } : undefined
  }))
  for (const entry of entries) {
    if (!entry) excluded.schema++
    else if (entry.opened.ok) {
      responses.push(entry.opened.value)
      if (entry.id === ownId) own = entry.opened.value
    } else if (entry.opened.stage === "decrypt") excluded.decrypt++
    else excluded.schema++
  }

  if (hash !== navigation.hash && navigation.hash) return { error: "A7" }
  const keySaved = vault.save(kind, id, key)
  const shareSaved = !admin || vault.save("shared", id, shareKey)
  const editSaved = !fromFragment || Boolean(own && vault.save("shared-response", id, fromFragment))
  if (navigation.hash && keySaved && shareSaved && editSaved) dropFragment(navigation)

  return { record: board.schedule, rawResponses: board.responses, form: opened.value, shareKey,
    adminSeed: admin ? key : undefined, joinToken, own, editSeed, responses, excluded,
    atLimit: board.responses.length >= MAX_RESPONSES, keySaved }
}

export function useSharedBoard(id: string, admin: boolean, answer: boolean) {
  const runtime = useRuntime()
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadSharedBoard>>>()
  useEffect(() => {
    let active = true
    void loadSharedBoard(id, admin, answer, runtime).then(result => {
      if (active) setLoaded(result)
    }).catch(() => { if (active) setLoaded({ error: "A7" }) })
    return () => { active = false }
  }, [id, admin, answer, runtime])
  return { loaded, setLoaded }
}

export function sharedAnswerPath(id: string, board: SharedBoard, fresh = false, fallbackEdit?: string) {
  const query = new URLSearchParams()
  if (board.adminSeed) query.set("from", "admin")
  if (fresh) query.set("new", "1")
  const path = `/${id}/shared/answer${query.size ? "?" + query.toString() : ""}`
  if (fallbackEdit || !board.keySaved) {
    return path + "#" + [board.adminSeed ?? board.shareKey, fallbackEdit].filter(Boolean).join(".")
  }
  return path
}

export function sharedResultsPath(id: string, board: SharedBoard) {
  const page = board.adminSeed ? "shared-admin" : "shared"
  return board.keySaved ? `/${id}/${page}` : buildUrl("", id, page, [board.adminSeed ?? board.shareKey])
}
