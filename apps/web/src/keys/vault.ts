import { scheduleIdSchema } from "@sa/shared"

export type PageKind = "answer" | "edit" | "shared" | "shared-admin" | "shared/answer"
type KeyKind = "shared" | "shared-admin" | "shared-response" | "pending-shared-answer" | "master" | "form" | "response" | "answered" | "created" | "pending-create" | "pending-answer"
type StoragePort = Pick<Storage, "getItem" | "setItem" | "removeItem">

export function parseFragment(hash: string, page: PageKind): [string, string?] | null {
  if (!hash.startsWith("#")) return null
  const [key, response, ...extra] = hash.slice(1).split(".")
  if (!scheduleIdSchema.safeParse(key).success || extra.length) return null
  if (response === undefined) return [key]
  return (page === "answer" || page === "shared" || page === "shared/answer") && scheduleIdSchema.safeParse(response).success ? [key, response] : null
}

export function buildUrl(origin: string, id: string, page: PageKind, keys: readonly string[]) {
  return `${origin}/${id}/${page}#${keys.join(".")}`
}

type RestoreUrl = { key: string } | { error: "url" | "origin" | "path" | "missing" | "key" }

export function parseRestoreUrl(text: string, origin: string, scheduleId: string, page: "edit" | "shared-admin" = "edit"): RestoreUrl {
  let url: URL
  try {
    url = new URL(text.trim())
  } catch {
    return { error: "url" }
  }
  if (url.origin !== origin || url.username || url.password) return { error: "origin" }
  if (url.pathname.replace(/\/$/, "") !== `/${scheduleId}/${page}` || url.search) return { error: "path" }
  if (!url.hash) return { error: "missing" }
  const fragment = parseFragment(url.hash, page)
  return fragment ? { key: fragment[0] } : { error: "key" }
}

export function answerFormKeyTransition(previous: string | null, candidate: string, shared: boolean, verified: boolean) {
  if (!verified) return "preserve"
  return shared || (previous !== null && previous !== candidate) ? "save_and_reset" : "save"
}

export class Vault {
  private readonly memory = new Map<string, string | null>()

  constructor(private readonly storage: StoragePort) {}

  private key(kind: KeyKind, id: string) {
    return id ? `sa:${kind}:${id}` : `sa:${kind}`
  }

  get(kind: KeyKind, id = ""): string | null {
    const key = this.key(kind, id)
    if (!this.memory.has(key)) {
      try {
        this.memory.set(key, this.storage.getItem(key))
      } catch {
        this.memory.set(key, null)
      }
    }
    return this.memory.get(key) ?? null
  }

  remember(kind: KeyKind, id: string, verified: string) {
    this.memory.set(this.key(kind, id), verified)
  }

  save(kind: KeyKind, id: string, verified: string) {
    const key = this.key(kind, id)
    this.memory.set(key, verified)
    try {
      this.storage.setItem(key, verified)
      return true
    } catch {
      return false
    }
  }

  remove(kind: KeyKind, id = "") {
    const key = this.key(kind, id)
    this.memory.set(key, null)
    try {
      this.storage.removeItem(key)
    } catch {
      // The current page can still forget the key.
    }
  }

  confirmAnswerForm(id: string, candidate: string, shared: boolean, verified: boolean) {
    const action = answerFormKeyTransition(this.get("form", id), candidate, shared, verified)
    if (action === "preserve") return false
    const saved = this.save("form", id, candidate)
    if (action === "save_and_reset") this.resetAnswer(id)
    return saved
  }

  resetAnswer(id: string) {
    this.remove("response", id)
    this.remove("answered", id)
  }

  removeSchedule(id: string) {
    for (const kind of ["master", "form", "pending-answer", "shared", "shared-admin", "shared-response", "pending-shared-answer"] as const) this.remove(kind, id)
    this.resetAnswer(id)
    for (const kind of ["created", "pending-create"] as const) {
      try {
        const owner = JSON.parse(this.get(kind) ?? "null") as { scheduleId?: string } | null
        if (owner?.scheduleId === id) this.remove(kind)
      } catch {
        // An unreadable marker cannot be attributed to this schedule.
      }
    }
  }
}

export const vault = new Vault({
  getItem: key => sessionStorage.getItem(key),
  setItem: (key, value) => sessionStorage.setItem(key, value),
  removeItem: key => sessionStorage.removeItem(key),
})
