import { buttonStyle } from "../components/controlStyles"
import { dropFragment, useRuntime } from "../runtime"
import { useEffect, useState } from "react"
import { createSchedule, decodeSeed, deriveOrganizer } from "@sa/crypto"
import { MAX_FORM_VERSION, normalizeFormDraft, scheduleIdSchema } from "@sa/shared"
import type { FormDefinition, FormEnvelope } from "@sa/shared"
import { copy, managementSubtitle } from "../copy"
import { errors } from "../copy/errors"
import type { ErrorId } from "../copy/errors"
import { Banner, CryptoProgress, Dialog, DialogActions, ErrorState, ExcludedResponsesBanner, Icon, KeyUrlCard, PageHeader, Toast } from "../components/common"
import { DeleteScheduleDialog } from "../components/DeleteScheduleDialog"
import { KeyRestoreForm } from "../components/KeyRestoreForm"
import { isReady, ScheduleEditor } from "../components/ScheduleEditor"
import { ResultGrid } from "../components/ResponseGrid"
import { TurnstileField } from "../components/TurnstileField"
import { loadManage } from "../flows/load"
import type { Managed } from "../flows/load"
import { deleteScheduleTransition, editScheduleTransition } from "../flows/transitions"
import { buildUrl, parseFragment } from "../keys/vault"

type Failure = { error: ErrorId; code?: string; retryOld?: boolean }

export function ManagePage({ id }: { id: string }) {
  const { api, vault, navigation } = useRuntime()
  const [loaded, setLoaded] = useState<Managed>()
  const [form, setForm] = useState<FormDefinition>()
  const [error, setError] = useState<Failure & { takeFocus?: boolean }>()
  const [storageFailed, setStorageFailed] = useState(false)
  const [sealed, setSealed] = useState<{ envelope: FormEnvelope; definition: FormDefinition }>()
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState("")
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)
  const [deleteToken, setDeleteToken] = useState("")
  const [deleteReset, setDeleteReset] = useState(0)
  const [deleteError, setDeleteError] = useState("")

  useEffect(() => {
    if (message !== copy.saved) return
    const timeout = window.setTimeout(() => setMessage(""), 4000)
    return () => window.clearTimeout(timeout)
  }, [message])

  function show(current: Managed) {
    setLoaded(current); setForm(current.form); setError(undefined)
  }

  useEffect(() => {
    let active = true
    async function open() {
      const hash = navigation.hash
      const previous = vault.get("master", id)
      const key = hash ? parseFragment(hash, "edit")?.[0] : previous
      if (!key || !scheduleIdSchema.safeParse(key).success) {
        if (hash) dropFragment(navigation)
        setError({ error: key || hash ? "M2" : "M1", code: key || hash ? "KEY_FORMAT_INVALID" : undefined, retryOld: Boolean(hash && previous) })
        return
      }
      const current = await loadManage(id, key, api, vault)
      if (!active) return
      if ("error" in current) {
        if (hash && current.error !== "M5") dropFragment(navigation)
        setError({ ...current, retryOld: Boolean(hash && previous) })
        return
      }
      const saved = hash ? vault.save("master", id, key) : true
      if (hash && saved) dropFragment(navigation)
      setStorageFailed(!saved)
      show(current)
    }
    void open().catch(() => { if (active) setError({ error: "M5" }) })
    return () => { active = false }
  }, [id, api, vault, navigation])

  function showError(failure: Failure) {
    setError({ ...failure, takeFocus: true })
  }

  async function restore(key: string, pasted = false) {
    try {
      const current = await loadManage(id, key, api, vault)
      if ("error" in current) {
        if (pasted && (current.error === "M2" || current.error === "M5")) return errors[current.error][0]
        showError(current)
        return
      }
      const saved = vault.save("master", id, key)
      setStorageFailed(!saved)
      if (saved) dropFragment(navigation)
      else navigation.replace(buildUrl(navigation.origin, id, "edit", [key]))
      show(current)
    } catch {
      return errors.M5[0]
    }
  }

  async function refresh() {
    const key = vault.get("master", id)
    if (!key) { showError({ error: "M1" }); return }
    setBusy(copy.loading)
    try {
      const current = await loadManage(id, key, api, vault)
      if ("error" in current) { showError(current); return }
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
      if (!master) { showError({ error: "M1" }); return }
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
        if (!key) { showError({ error: "M1" }); return }
        const current = await loadManage(id, key, api, vault)
        if ("error" in current) showError(current)
        else { show(current); setMessage(copy.becameLocked) }
      } else if (action === "missing") showError({ error: "M4" })
      else if (action === "tampered") showError({ error: "M3", code: "AUTH_INVALID" })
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
      if (!master) { showError({ error: "M1" }); return }
      const organizer = await deriveOrganizer(decodeSeed(master))
      const result = await api.w5(id, deleteToken, organizer.signingKey)
      const action = deleteScheduleTransition(result)
      if (action === "deleted") {
        vault.removeSchedule(id)
        close()
        navigation.assign("/")
      } else if (action === "tampered") {
        close()
        showError({ error: "M3", code: "AUTH_INVALID" })
      } else setDeleteError(action === "turnstile" ? copy.rejected : copy.network)
    } catch { setDeleteError(copy.network) }
    finally { setBusy(""); setDeleteToken(""); setDeleteReset(value => value + 1) }
  }

  if (error) return <ErrorState {...error}>
    {error.retryOld && <button className={buttonStyle.normal} onClick={() => { const key = vault.get("master", id); if (key) void restore(key) }}>{copy.oldKey}</button>}
    {(error.error === "M1" || error.error === "M2") && <KeyRestoreForm id={id} open={seed => restore(seed, true)} />}
    {error.error === "M4" && <a className={buttonStyle.link} href="/">{copy.newSchedule}</a>}
    {error.error === "M5" && <button className={buttonStyle.normal} onClick={() => navigation.reload()}>{copy.reload}</button>}
  </ErrorState>
  if (!loaded || !form) return <CryptoProgress fullPage message={copy.loading} />
  const locked = loaded.responseCount > 0
  return <>
    <PageHeader title={loaded.form.title} subtitle={managementSubtitle(loaded.responseCount)} />
    {storageFailed && <>
      <Banner kind="warning">{copy.storage}</Banner>
      <KeyUrlCard kind="admin" buildUrl={() => buildUrl(navigation.origin, id, "edit", [vault.get("master", id) ?? ""])} />
    </>}
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] gap-3">
      <KeyUrlCard kind="answer" compact showDetails={!locked} buildUrl={() => buildUrl(navigation.origin, id, "answer", [vault.get("form", id) ?? ""])} />
      {!storageFailed && <KeyUrlCard kind="admin" compact showDetails={!locked} buildUrl={() => buildUrl(navigation.origin, id, "edit", [vault.get("master", id) ?? ""])} />}
    </div>
    {!locked && !storageFailed && <p className="flex items-start gap-2 text-label text-muted"><Icon className="mt-[.2rem]" name="Info" />{copy.bookmark}</p>}
    {busy && busy !== copy.deleting && <CryptoProgress message={busy} />}
    {locked ? <section>
      {message === copy.becameLocked && <Banner kind="warning" takeFocus>{message}</Banner>}
      <ExcludedResponsesBanner counts={loaded.excluded} />
      {loaded.responses.length > 0 ? <ResultGrid form={loaded.form} responses={loaded.responses} /> : <><h2>{copy.results}</h2><p>{copy.noDisplay}</p></>}
    </section> : <section className="space-y-[.85rem]">
      <div className="flex flex-wrap items-center gap-2"><h2>{copy.edit}</h2><span className="text-sm text-muted">{copy.canEdit}</span></div>
      <form className="space-y-[.85rem]" onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset disabled={Boolean(busy) || Boolean(sealed) || message === copy.externalEdit} className="space-y-[.85rem]"><ScheduleEditor key={loaded.formVersion} form={form} change={setForm} lockedMode /></fieldset>
        {message === copy.saved ? <Toast>{message}</Toast> : message && <Banner takeFocus={message === copy.externalEdit} kind={sealed || message === copy.externalEdit ? "warning" : "error"}>{message}</Banner>}
        {message !== copy.externalEdit && <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="space-y-[.85rem]">
          <TurnstileField flow="W4" disabled={Boolean(busy)} onToken={setToken} reset={reset} />
          <div className="flex justify-end"><button className={buttonStyle.primary} disabled={!token || (!sealed && !isReady(form)) || loaded.formVersion >= MAX_FORM_VERSION}>{sealed ? copy.resendSave : copy.save}</button></div>
        </fieldset>}
        {(sealed || message === copy.externalEdit) && !busy && <Dialog title={copy.reloadLatest} trigger={copy.reloadLatest}
          actions={close => <DialogActions close={close}><button className={buttonStyle.primary} type="button" onClick={() => { close(); void refresh() }}>{copy.latest}</button></DialogActions>}>
          <p>{copy.reloadConfirm}</p>
        </Dialog>}
      </form>
      <section className="grid gap-2 border-t border-line pt-4"><h2>{copy.results}</h2><p className="text-muted">{copy.noAnswers}</p></section>
    </section>}
    <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4">
      {locked && <p className="me-auto text-sm text-muted"><strong className="me-3 text-ink">{copy.lockedHeading}</strong>{copy.locked}</p>}
      <DeleteScheduleDialog active={Boolean(busy)} deleting={busy === copy.deleting} error={deleteError}
        token={deleteToken} reset={deleteReset} onToken={setDeleteToken} onDelete={close => void remove(close)} />
    </footer>
  </>
}
