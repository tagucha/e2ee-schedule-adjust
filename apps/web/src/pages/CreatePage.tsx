import { useCallback, useEffect, useState } from "react"
import { createSchedule, deriveOrganizer, encodeBase64url, openScheduleAsOrganizer } from "@sa/crypto"
import { normalizeFormDraft } from "@sa/shared"
import { copy } from "../copy"
import { Banner, CryptoProgress, FocusHeading, KeyUrlCard, SecurityBadge } from "../components/common"
import { initialForm, ScheduleEditor } from "../components/ScheduleEditor"
import { TurnstileField } from "../components/TurnstileField"
import { Recovery, SaveConfirmation } from "../components/Recovery"
import { buildUrl, vault } from "../keys/vault"
import { confirmCreate, finishCreate, removePending, sendCreate } from "../flows/pending"
import { pendingWriteTransition } from "../flows/transitions"
import { readPending, savePending, unknownOutcome } from "../pending/pending"
import type { CreatePending } from "../pending/pending"

function createdId() {
  const saved = vault.get("created")
  try {
    const record = JSON.parse(saved ?? "null") as { scheduleId?: string } | null
    const id = record?.scheduleId
    return id && vault.get("master", id) && vault.get("form", id) ? id : ""
  } catch { return "" }
}

function createDraftUrl() {
  const draft = readPending(vault) as CreatePending | undefined
  return draft ? buildUrl(location.origin, draft.scheduleId, "edit", [draft.masterSeed]) : ""
}

export function CreatePage() {
  const [form, setForm] = useState(initialForm)
  const [id, setId] = useState(createdId)
  const [preview, setPreview] = useState("")
  const [pending, setPending] = useState(() => Boolean(readPending(vault)))
  const [backup, setBackup] = useState(false)
  const [saveRequired, setSaveRequired] = useState(false)
  const [backupDone, setBackupDone] = useState(false)
  const [message, setMessage] = useState("")
  const [recoveryError, setRecoveryError] = useState(false)
  const [busy, setBusy] = useState(() => readPending(vault) ? copy.loading : "")
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)

  const complete = useCallback((entry: CreatePending) => {
    setSaveRequired(!finishCreate(entry))
    setId(entry.scheduleId)
    setPending(false)
    setBackup(false)
  }, [])

  const check = useCallback(async (entry: CreatePending, missingMessage: string = copy.pendingCreate, afterRejection = false) => {
    setBusy(copy.loading)
    const outcome = await confirmCreate(entry)
    if (outcome === "registered") complete(entry)
    else {
      const draft = await openScheduleAsOrganizer(entry.scheduleId, entry.masterSeed, entry.requestBody.schedule)
      setRecoveryError(draft.ok && outcome === "missing" && afterRejection)
      setPreview(draft.ok ? draft.value.title : "")
      setMessage(!draft.ok ? copy.unverified : outcome === "missing" ? missingMessage : outcome === "offline" ? copy.unchecked : copy.unverified)
    }
    setBusy("")
  }, [complete])

  useEffect(() => {
    const entry = readPending(vault, undefined, true) as CreatePending | undefined
    if (!entry) return
    savePending(vault, entry, "")
    let active = true
    queueMicrotask(() => {
      if (active) void check(entry).catch(() => { setBusy(""); setMessage(copy.unchecked) })
    })
    return () => { active = false }
  }, [check])

  async function send(entry: CreatePending, proof: string) {
    setBusy(copy.sending)
    setMessage("")
    try {
      const decision = pendingWriteTransition("W1", await sendCreate(entry, proof), entry.outcomeUnknown)
      setRecoveryError(false)
      setBackup(false)
      switch (decision.action) {
        case "registered": complete(entry); break
        case "confirm": {
          const reason = decision.onMissing
          await check(entry, reason === "pending" ? copy.pendingCreate : reason === "turnstile" ? copy.rejected : copy.sendError, reason !== "pending")
          break
        }
        case "unknown":
          savePending(vault, unknownOutcome(entry), "")
          setPending(true)
          setMessage(copy.unknown)
          break
        case "reject":
          removePending({ event: "rejected", outcomeUnknown: entry.outcomeUnknown })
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

  const url = (kind: "master" | "form") => buildUrl(location.origin, id, kind === "master" ? "edit" : "answer", [vault.get(kind, id) ?? ""])
  if (id && !pending) return <>
    <FocusHeading>{copy.created}</FocusHeading><p>{copy.completedNote}</p>
    {saveRequired && <SaveConfirmation done={() => { removePending({ event: "backup_confirmed" }); setSaveRequired(false); setBackupDone(true) }} />}
    {backupDone && <Banner kind="success">{copy.backupDone}</Banner>}
    <KeyUrlCard kind="admin" buildUrl={() => url("master")} />
    <KeyUrlCard kind="answer" buildUrl={() => url("form")} />
    {saveRequired && <p>{copy.backupProceed}</p>}
    <nav className="actions"><button type="button" onClick={() => location.assign(url("master"))}>{copy.editLink}</button>
      <button disabled={saveRequired} onClick={() => { vault.remove("created"); setId(""); setBackupDone(false); setForm(initialForm) }}>{copy.newSchedule}</button></nav>
  </>

  const entry = pending ? readPending(vault) as CreatePending | undefined : undefined
  return <>
    <div className="heading"><h1 id="page-title">{copy.create}</h1><SecurityBadge /></div>
    {pending && preview && <p>{copy.title} · {preview}</p>}
    {entry && <Recovery flow="W1" error={recoveryError} message={message || copy.loading} busy={Boolean(busy)}
      backup={backup ? { kind: "admin", buildUrl: () => createDraftUrl() } : undefined}
      check={!backup ? () => void check(entry) : undefined}
      retry={!busy && message !== copy.unchecked && message !== copy.unverified ? proof => void send(entry, proof) : undefined} discard={() => { removePending({ event: "discarded" }); setRecoveryError(false); setPending(false); setBackup(false); setMessage("") }} />}
    {busy && <CryptoProgress message={busy} />}
    {!pending && <form onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="form-body">
        <ScheduleEditor form={form} change={setForm} />
        <p>{copy.createNote}</p>
        <TurnstileField flow="W1" disabled={Boolean(busy)} onToken={setToken} reset={reset} />
        {message && <Banner kind="error">{message}</Banner>}
        <button className="primary" disabled={!token}>{copy.createSubmit}</button>
      </fieldset>
    </form>}
  </>
}
