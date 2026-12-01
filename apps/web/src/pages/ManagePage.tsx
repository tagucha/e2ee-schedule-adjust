import { useEffect, useState } from "react"
import { createSchedule, decodeSeed, deriveOrganizer } from "@sa/crypto"
import { MAX_FORM_VERSION, normalizeFormDraft, scheduleIdSchema } from "@sa/shared"
import type { FormDefinition, FormEnvelope } from "@sa/shared"
import { api } from "../api/client"
import { copy, countLabel } from "../copy"
import { errors } from "../copy/errors"
import type { ErrorId } from "../copy/errors"
import { Banner, CryptoProgress, Dialog, ErrorState, ExcludedResponsesBanner, KeyUrlCard, SecurityBadge } from "../components/common"
import { KeyRestoreForm } from "../components/KeyRestoreForm"
import { ScheduleEditor } from "../components/ScheduleEditor"
import { ResultGrid } from "../components/ResponseGrid"
import { TurnstileField } from "../components/TurnstileField"
import { dropFragment, loadManage } from "../flows/load"
import type { Managed } from "../flows/load"
import { deleteScheduleTransition, editScheduleTransition } from "../flows/transitions"
import { buildUrl, parseFragment, vault } from "../keys/vault"

type Failure = { error: ErrorId; code?: string; retryOld?: boolean }

export function ManagePage({ id }: { id: string }) {
  const [loaded, setLoaded] = useState<Managed>()
  const [form, setForm] = useState<FormDefinition>()
  const [error, setError] = useState<Failure>()
  const [storageFailed, setStorageFailed] = useState(false)
  const [sealed, setSealed] = useState<{ envelope: FormEnvelope; definition: FormDefinition }>()
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState("")
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)
  const [deleteToken, setDeleteToken] = useState("")
  const [deleteReset, setDeleteReset] = useState(0)
  const [deleteError, setDeleteError] = useState("")

  function show(current: Managed) {
    setLoaded(current); setForm(current.form); setError(undefined)
  }

  useEffect(() => {
    let active = true
    async function open() {
      const hash = location.hash
      const previous = vault.get("master", id)
      const key = hash ? parseFragment(hash, "edit")?.[0] : previous
      if (!key || !scheduleIdSchema.safeParse(key).success) {
        if (hash) dropFragment()
        setError({ error: key || hash ? "M2" : "M1", code: key || hash ? "KEY_FORMAT_INVALID" : undefined, retryOld: Boolean(hash && previous) })
        return
      }
      const current = await loadManage(id, key)
      if (!active) return
      if ("error" in current) {
        if (hash && current.error !== "M5") dropFragment()
        setError({ ...current, retryOld: Boolean(hash && previous) })
        return
      }
      const saved = hash ? vault.save("master", id, key) : true
      if (hash && saved) dropFragment()
      setStorageFailed(!saved)
      show(current)
    }
    void open().catch(() => { if (active) setError({ error: "M5" }) })
    return () => { active = false }
  }, [id])

  async function restore(key: string, pasted = false) {
    try {
      const current = await loadManage(id, key)
      if ("error" in current) {
        if (pasted && (current.error === "M2" || current.error === "M5")) return errors[current.error][0]
        setError(current)
        return
      }
      const saved = vault.save("master", id, key)
      setStorageFailed(!saved)
      if (saved) dropFragment()
      else history.replaceState(history.state, "", buildUrl(location.origin, id, "edit", [key]))
      show(current)
    } catch {
      return errors.M5[0]
    }
  }

  async function refresh() {
    const key = vault.get("master", id)
    if (!key) { setError({ error: "M1" }); return }
    setBusy(copy.loading)
    try {
      const current = await loadManage(id, key)
      if ("error" in current) { setError(current); return }
      show(current)
      setSealed(undefined)
      setMessage("")
    } catch { setMessage(copy.network) }
    finally { setBusy(""); setToken(""); setReset(value => value + 1) }
  }

  async function save() {
    if (!loaded || !form || !token || busy || loaded.responseCount || loaded.formVersion >= MAX_FORM_VERSION) return
    let definition
    try { definition = sealed?.definition ?? normalizeFormDraft(form) } catch { setMessage(copy.invalid); return }
    setBusy(copy.saving)
    setMessage("")
    try {
      const master = vault.get("master", id)
      if (!master) { setError({ error: "M1" }); return }
      const organizer = await deriveOrganizer(decodeSeed(master))
      const envelope = sealed?.envelope ?? (await createSchedule(organizer, definition, loaded.formVersion + 1)).form
      const result = await api.w4(id, envelope, token, organizer.signingKey)
      const action = editScheduleTransition(result)
      if (action === "saved") {
        setSealed(undefined)
        setLoaded({ ...loaded, form: definition, formVersion: envelope.formVersion, record: { ...loaded.record, form: envelope } })
        setForm(definition)
        setMessage(copy.saved)
      } else if (action === "resend") {
        setSealed({ envelope, definition })
        setMessage(copy.lostSave)
      } else if (action === "locked") {
        setSealed(undefined)
        const key = vault.get("master", id)
        if (!key) { setError({ error: "M1" }); return }
        const current = await loadManage(id, key)
        if ("error" in current) setError(current)
        else { show(current); setMessage(copy.becameLocked) }
      } else if (action === "missing") setError({ error: "M4" })
      else if (action === "tampered") setError({ error: "M3", code: "AUTH_INVALID" })
      else if (action === "conflict") { setSealed(undefined); setMessage(copy.externalEdit) }
      else setMessage(action === "turnstile" ? copy.rejected : copy.sendError)
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy(""); setToken(""); setReset(value => value + 1) }
  }

  async function remove(close: () => void) {
    if (!loaded || !deleteToken || busy) return
    setBusy(copy.deleting)
    setDeleteError("")
    try {
      const master = vault.get("master", id)
      if (!master) { setError({ error: "M1" }); return }
      const organizer = await deriveOrganizer(decodeSeed(master))
      const result = await api.w5(id, deleteToken, organizer.signingKey)
      const action = deleteScheduleTransition(result)
      if (action === "deleted") {
        vault.removeSchedule(id)
        close()
        location.assign("/")
      } else if (action === "tampered") {
        close()
        setError({ error: "M3", code: "AUTH_INVALID" })
      } else setDeleteError(action === "turnstile" ? copy.rejected : copy.network)
    } catch { setDeleteError(copy.network) }
    finally { setBusy(""); setDeleteToken(""); setDeleteReset(value => value + 1) }
  }

  if (error) return <ErrorState {...error}>
    {error.retryOld && <button onClick={() => { const key = vault.get("master", id); if (key) void restore(key) }}>{copy.oldKey}</button>}
    {(error.error === "M1" || error.error === "M2") && <KeyRestoreForm id={id} open={seed => restore(seed, true)} />}
    {error.error === "M4" && <a href="/">{copy.create}</a>}
    {error.error === "M5" && <button onClick={() => location.reload()}>{copy.reload}</button>}
  </ErrorState>
  if (!loaded || !form) return <CryptoProgress message={copy.loading} />
  const locked = loaded.responseCount > 0
  return <>
    <div className="heading"><h1 id="page-title">{loaded.form.title}</h1><div className="actions"><span>{copy.timezone}</span><SecurityBadge verified /></div></div>
    {storageFailed && <>
      <Banner kind="warning">{copy.storage}</Banner>
      <KeyUrlCard kind="admin" buildUrl={() => buildUrl(location.origin, id, "edit", [vault.get("master", id) ?? ""])} />
    </>}
    {busy && busy !== copy.deleting && <CryptoProgress message={busy} />}
    {locked ? <section>
      <h2>{copy.results} <small>({countLabel(loaded.responseCount)})</small></h2>
      {message === copy.becameLocked && <Banner kind="warning" takeFocus>{message}</Banner>}
      <p>{copy.locked}</p>
      <ExcludedResponsesBanner counts={loaded.excluded} />
      {loaded.responses.length > 0 ? <ResultGrid form={loaded.form} responses={loaded.responses} /> : <p>{copy.noDisplay}</p>}
    </section> : <section>
      <h2>{copy.edit}</h2><p>{copy.canEdit}</p><p>{copy.noAnswers}</p>
      <form onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset disabled={Boolean(busy) || Boolean(sealed) || message === copy.externalEdit} className="form-body"><ScheduleEditor form={form} change={setForm} lockedMode /></fieldset>
        {message && <Banner takeFocus={message === copy.externalEdit} kind={message === copy.saved ? "success" : sealed || message === copy.externalEdit ? "warning" : "error"}>{message}</Banner>}
        {message !== copy.externalEdit && <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="form-body">
          <TurnstileField flow="W4" disabled={Boolean(busy)} onToken={setToken} reset={reset} />
          <button className="primary" disabled={!token || loaded.formVersion >= MAX_FORM_VERSION}>{sealed ? copy.resendSave : copy.save}</button>
        </fieldset>}
        {(sealed || message === copy.externalEdit) && !busy && <Dialog title={copy.reloadLatest} trigger={copy.reloadLatest}>
          {close => <><p>{copy.reloadConfirm}</p><button type="button" onClick={() => { close(); void refresh() }}>{copy.latest}</button></>}
        </Dialog>}
      </form>
    </section>}
    <div className="cards">
      <KeyUrlCard kind="answer" compact buildUrl={() => buildUrl(location.origin, id, "answer", [vault.get("form", id) ?? ""])} />
      {!storageFailed && <KeyUrlCard kind="admin" compact buildUrl={() => buildUrl(location.origin, id, "edit", [vault.get("master", id) ?? ""])} />}
    </div>
    {!storageFailed && <p>{copy.bookmark}</p>}
    <Dialog title={copy.remove} trigger={copy.remove} busy={busy === copy.deleting}>{close => <>
      <p>{copy.removeConfirm}</p>
      {busy === copy.deleting && <CryptoProgress message={busy} />}
      <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="form-body">
        <TurnstileField flow="W5" disabled={Boolean(busy)} onToken={setDeleteToken} reset={deleteReset} />
        {deleteError && <Banner kind="error">{deleteError}</Banner>}
        <button type="button" className="danger" disabled={!deleteToken} onClick={() => void remove(close)}>{copy.remove}</button>
      </fieldset>
    </>}</Dialog>
  </>
}
