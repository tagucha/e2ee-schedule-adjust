import { buttonStyle } from "../components/controlStyles"
import { useRuntime } from "../runtime"
import { useCallback, useEffect, useState } from "react"
import { createSchedule, deriveOrganizer, encodeBase64url, openScheduleAsOrganizer } from "@sa/crypto"
import { normalizeFormDraft } from "@sa/shared"
import { appTitle, copy } from "../copy"
import { Banner, CompletionHeading, CryptoProgress, Icon, KeyUrlCard, PageHeader } from "../components/common"
import { initialForm, isReady, ScheduleEditor } from "../components/ScheduleEditor"
import { TurnstileField } from "../components/TurnstileField"
import { Recovery, SaveConfirmation } from "../components/Recovery"
import { buildUrl } from "../keys/vault"
import { confirmCreate, finishCreate, removePending, sendCreate } from "../flows/pending"
import { pendingWriteTransition } from "../flows/transitions"
import { readPending, savePending, unknownOutcome } from "../pending/pending"
import type { CreatePending } from "../pending/pending"

function createdId(vault: ReturnType<typeof useRuntime>["vault"]) {
  const saved = vault.get("created")
  try {
    const record = JSON.parse(saved ?? "null") as { scheduleId?: string } | null
    const id = record?.scheduleId
    return id && vault.get("master", id) && vault.get("form", id) ? id : ""
  } catch { return "" }
}

function createDraftUrl(vault: ReturnType<typeof useRuntime>["vault"], origin: string) {
  const draft = readPending(vault) as CreatePending | undefined
  return draft ? buildUrl(origin, draft.scheduleId, "edit", [draft.masterSeed]) : ""
}

export function CreatePage() {
  const { api, vault, navigation } = useRuntime()
  const [form, setForm] = useState(initialForm)
  const [{ id, takeFocus }, setCompletion] = useState(() => ({ id: createdId(vault), takeFocus: false }))
  const [preview, setPreview] = useState("")
  const [pending, setPending] = useState(() => Boolean(readPending(vault)))
  const [backup, setBackup] = useState(false)
  const [saveConfirmation, setSaveConfirmation] = useState<"unneeded" | "required" | "confirmed">("unneeded")
  const saveRequired = saveConfirmation === "required"
  const [message, setMessage] = useState("")
  const [recoveryError, setRecoveryError] = useState(false)
  const [busy, setBusy] = useState(() => readPending(vault) ? copy.loading : "")
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)

  const complete = useCallback((entry: CreatePending, takeFocus = true) => {
    setSaveConfirmation(finishCreate(entry, vault) ? "unneeded" : "required")
    setCompletion({ id: entry.scheduleId, takeFocus })
    setPending(false)
    setBackup(false)
  }, [vault])

  const check = useCallback(async (entry: CreatePending, { missingMessage = copy.pendingCreate, afterRejection = false, takeFocus = true }: {
    missingMessage?: string; afterRejection?: boolean; takeFocus?: boolean;
  } = {}) => {
    setBusy(copy.loading)
    const outcome = await confirmCreate(entry, api)
    if (outcome === "registered") complete(entry, takeFocus)
    else {
      const draft = await openScheduleAsOrganizer(entry.scheduleId, entry.masterSeed, entry.requestBody.schedule)
      setRecoveryError(draft.ok && outcome === "missing" && afterRejection)
      setPreview(draft.ok ? draft.value.title : "")
      setMessage(!draft.ok ? copy.unverified : outcome === "missing" ? missingMessage : outcome === "offline" ? copy.unchecked : copy.unverified)
    }
    setBusy("")
  }, [api, complete])

  useEffect(() => {
    const entry = readPending(vault, undefined, true) as CreatePending | undefined
    if (!entry) return
    savePending(vault, entry, "")
    let active = true
    queueMicrotask(() => {
      if (active) void check(entry, { takeFocus: false }).catch(() => { setBusy(""); setMessage(copy.unchecked) })
    })
    return () => { active = false }
  }, [check, vault])

  async function send(entry: CreatePending, proof: string) {
    setBusy(copy.sending)
    setMessage("")
    try {
      const decision = pendingWriteTransition("W1", await sendCreate(entry, proof, api), entry.outcomeUnknown)
      setRecoveryError(false)
      setBackup(false)
      switch (decision.action) {
        case "registered": complete(entry); break
        case "confirm": {
          const reason = decision.onMissing
          await check(entry, {
            missingMessage: reason === "pending" ? copy.pendingCreate : reason === "turnstile" ? copy.rejected : copy.sendError,
            afterRejection: reason !== "pending",
          })
          break
        }
        case "unknown":
          savePending(vault, unknownOutcome(entry), "")
          setPending(true)
          setMessage(copy.unknown)
          break
        case "reject":
          removePending({ event: "rejected", outcomeUnknown: entry.outcomeUnknown }, undefined, vault)
          setPending(false)
          setMessage(copy.sendError)
          break
        case "retain": setMessage(copy.rejected); break
      }
    } catch {
      setMessage(copy.cryptoError)
    } finally {
      setToken("")
      setReset(value => value + 1)
      setBusy("")
    }
  }

  async function submit() {
    if (!token || busy || pending) return
    let definition
    try { definition = normalizeFormDraft(form) } catch { setMessage(copy.invalid); return }
    setBusy(copy.creating)
    try {
      const seed = crypto.getRandomValues(new Uint8Array(32))
      const organizer = await deriveOrganizer(seed)
      setBusy(copy.sealing)
      const schedule = await createSchedule(organizer, definition, 1)
      const entry: CreatePending = {
        masterSeed: encodeBase64url(seed), formKey: encodeBase64url(organizer.formKey),
        scheduleId: organizer.scheduleId, requestBody: { schedule }, outcomeUnknown: false,
      }
      setPreview(definition.title)
      setPending(true)
      if (savePending(vault, entry, "")) await send(entry, token)
      else { setBackup(true); setMessage(copy.backup) }
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy("") }
  }

  const url = (kind: "master" | "form") => buildUrl(navigation.origin, id, kind === "master" ? "edit" : "answer", [vault.get(kind, id) ?? ""])
  const completionCard = () => <KeyUrlCard heading="h3" kind="admin" buildUrl={() => url("master")} />
  if (id && !pending) return <>
    <PageHeader title={appTitle} />
    <div className="grid max-w-[52rem] grid-cols-1 gap-6">
      <div>
        <CompletionHeading takeFocus={takeFocus}>{copy.created}</CompletionHeading>
        <p className="text-muted">{copy.completedNote}</p>
      </div>
      <section className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-[.6rem]" aria-labelledby="save-admin">
        <span className="grid size-9 place-content-center border border-line font-bold" aria-hidden="true">1</span>
        <h2 id="save-admin">{copy.saveAdminStep}</h2>
        <div className="col-start-2 min-w-0 max-xs:col-span-full">
          {saveConfirmation === "unneeded" ? completionCard() : <SaveConfirmation confirmed={!saveRequired} done={() => {
            removePending({ event: "backup_confirmed" }, undefined, vault)
            setSaveConfirmation("confirmed")
          }}>
            {completionCard()}
          </SaveConfirmation>}
        </div>
      </section>
      <section className="grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-[.6rem]" aria-labelledby="share-answer">
        <span className="grid size-9 place-content-center border border-line font-bold" aria-hidden="true">2</span>
        <h2 id="share-answer">{copy.shareAnswerStep}</h2>
        <div className="col-start-2 min-w-0 max-xs:col-span-full"><KeyUrlCard heading="h3" kind="answer" buildUrl={() => url("form")} /></div>
      </section>
      {saveRequired && <p>{copy.backupProceed}</p>}
      <nav className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4 max-md:flex-col-reverse max-md:items-stretch">
        <button className={buttonStyle.normal} disabled={saveRequired} onClick={() => {
          vault.remove("created"); setCompletion({ id: "", takeFocus: false }); setSaveConfirmation("unneeded"); setForm(initialForm)
        }}>{copy.newSchedule}</button>
        <button className={buttonStyle.primary} type="button" onClick={() => navigation.assign(url("master"))}>
          {copy.editLink} <span aria-hidden="true">→</span>
        </button>
      </nav>
    </div>
  </>

  const entry = pending ? readPending(vault) as CreatePending | undefined : undefined
  return <>
    <PageHeader title={copy.create} />
    {pending && preview && <p>{copy.title} · {preview}</p>}
    {entry && <Recovery flow="W1" error={recoveryError} message={message || copy.loading} busy={Boolean(busy)}
      backup={backup ? { kind: "admin", buildUrl: () => createDraftUrl(vault, navigation.origin) } : undefined}
      check={!backup ? () => void check(entry) : undefined}
      retry={!busy && message !== copy.unchecked && message !== copy.unverified ? proof => void send(entry, proof) : undefined} discard={() => { removePending({ event: "discarded" }, undefined, vault); setRecoveryError(false); setPending(false); setBackup(false); setMessage("") }} />}
    {pending && busy && <CryptoProgress message={busy} />}
    {!pending && <form className="space-y-[.85rem]" onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="space-y-[.85rem]">
        <ScheduleEditor form={form} change={setForm} />
        <TurnstileField flow="W1" disabled={Boolean(busy)} onToken={setToken} reset={reset} />
        {message && <Banner kind="error">{message}</Banner>}
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4 max-md:[&>div]:w-full max-md:[&>div>button]:w-full">
          <p className="me-auto flex items-start gap-2 text-label leading-[1.4] text-muted"><Icon className="mt-[.2rem]" name="Lock" />{copy.createNote}</p>
          <div>{busy && <CryptoProgress message={busy} />}<button className={buttonStyle.primary} disabled={!token || !isReady(form)}>{copy.createSubmit}</button></div>
        </footer>
      </fieldset>
    </form>}
  </>
}
