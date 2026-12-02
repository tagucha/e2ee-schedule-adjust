import { signRequest, utf8 } from "@sa/crypto"
import { API_ERROR_STATUS, apiErrorSchema } from "@sa/shared"
import type { ApiErrorCode, FormEnvelope, ResponseRecord, ScheduleRecord, SharedScheduleRecord, SharedResponseRecord } from "@sa/shared"

type Signer = Parameters<typeof signRequest>[1]
export type ApiResult =
  | { ok: true; status: number; value: unknown }
  | { ok: false; status: number; code?: ApiErrorCode }

export function createClient(fetcher = fetch, now = () => Date.now()) {
  let clockOffsetMs = 0
  async function request(method: string, path: string, signer?: Signer, data?: object, joinToken?: string): Promise<ApiResult> {
    const body = data === undefined ? undefined : JSON.stringify(data)
    async function send(timestamp: number, retry: boolean): Promise<ApiResult> {
      try {
        const auth = signer ? await signRequest({ timestamp: String(timestamp), method, path, body: utf8(body ?? "") }, signer) : {}
        const response = await fetcher(path, {
          method, body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15_000),
          headers: { ...auth, ...(joinToken ? { "X-Schedule-Token": joinToken } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        })
        const value: unknown = await response.json()
        if (response.ok) return { ok: true, status: response.status, value }
        const parsed = apiErrorSchema.safeParse(value)
        if (!parsed.success || API_ERROR_STATUS[parsed.data.error.code] !== response.status) return { ok: false, status: response.status }
        const { error } = parsed.data
        if (signer && retry && error.code === "auth_expired") {
          clockOffsetMs = error.serverTime * 1000 - now()
          return send(error.serverTime, false)
        }
        return { ok: false, status: response.status, code: error.code }
      } catch {
        return { ok: false, status: 0 }
      }
    }
    return send(Math.floor((now() + clockOffsetMs) / 1000), true)
  }

  const root = "/api/schedules"
  const schedule = (id: string) => `${root}/${id}`
  const answers = (id: string) => `${schedule(id)}/responses`
  const answer = (id: string, responseId: string) => `${answers(id)}/${responseId}`
  const manage = (id: string) => `${schedule(id)}/manage`
  const shared = (id: string) => `/api/shared/${id}`
  return {
    getSharedBoard: (id: string, joinToken: string) => request("GET", shared(id), undefined, undefined, joinToken),
    createSharedSchedule: (schedule: SharedScheduleRecord, turnstileToken: string) => request("POST", "/api/shared", undefined, { schedule, turnstileToken }),
    createSharedResponse: (id: string, response: SharedResponseRecord, turnstileToken: string, joinToken: string, editVerifier: string) => request("POST", `${shared(id)}/responses`, undefined, { response, turnstileToken, joinToken, editVerifier }),
    updateSharedResponse: (id: string, response: SharedResponseRecord, turnstileToken: string, editToken: string) => request("PUT", `${shared(id)}/responses/${response.responseId}`, undefined, { response, turnstileToken, editToken }),
    deleteSharedSchedule: (id: string, turnstileToken: string, deleteToken: string) => request("DELETE", shared(id), undefined, { turnstileToken, deleteToken }),
    r1: (id: string) => request("GET", schedule(id)),
    r2: (id: string, responseId: string) => request("GET", answer(id, responseId)),
    m1: (id: string, signer: Signer) => request("GET", manage(id), signer),
    w1: (record: ScheduleRecord, token: string, signer: Signer) => request("POST", root, signer, { schedule: record, turnstileToken: token }),
    w2: (id: string, record: ResponseRecord, token: string, joinToken: string, signer: Signer) => request("POST", answers(id), signer, { response: record, turnstileToken: token, joinToken }),
    w3: (id: string, record: ResponseRecord, token: string, signer: Signer) => request("PUT", answer(id, record.responseId), signer, { response: record, turnstileToken: token }),
    w4: (id: string, form: FormEnvelope, token: string, signer: Signer) => request("PATCH", manage(id), signer, { form, turnstileToken: token }),
    w5: (id: string, token: string, signer: Signer) => request("DELETE", manage(id), signer, { turnstileToken: token }),
  }
}
export const api = createClient()
