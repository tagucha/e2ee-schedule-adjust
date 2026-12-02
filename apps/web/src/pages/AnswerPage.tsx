import { buttonStyle } from "../components/controlStyles"
import { dropFragment, useRuntime } from "../runtime"
import { useEffect, useState } from "react"
import { createResponse, decodeSeed, deriveRespondent, encodeBase64url, randomSeed } from "@sa/crypto"
import { countCodePoints, normalizeText, responseBodySchema, scheduleIdSchema } from "@sa/shared"
import type { ResponseBody } from "@sa/shared"
import { copy } from "../copy"
import { NameField } from "../components/NameField"
import type { ErrorId } from "../copy/errors"
import { Banner, CompletionHeading, CryptoProgress, ErrorState, KeyUrlCard, PageHeader } from "../components/common"
import { Recovery, SaveConfirmation } from "../components/Recovery"
import { AnswerGrid } from "../components/ResponseGrid"
import { TurnstileField } from "../components/TurnstileField"
import { loadAnswer, loadOwn } from "../flows/load"
import type { Loaded } from "../flows/load"
import { confirmAnswer, finishAnswer, openPendingAnswer, removePending, sendAnswer } from "../flows/pending"
import { buildUrl, parseFragment } from "../keys/vault"
import { pendingWriteTransition, responseReadTransition, updateResponseRecovery, updateResponseTransition } from "../flows/transitions"
import { readPending, savePending, unknownOutcome } from "../pending/pending"
import type { AnswerPending } from "../pending/pending"
import { blankAnswer, inheritAnswer } from "../schedule/grid"

type ErrorView = { error: ErrorId; code?: string; retryOld?: boolean }

export function AnswerPage({ id }: { id: string }) {
  const { api, vault, navigation } = useRuntime()
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState<Loaded>()
  const [opening, setOpening] = useState(true)
  const [body, setBody] = useState<ResponseBody>({ name: "", answers: [] })
  const [added, setAdded] = useState(new Set<number>())
  const [error, setError] = useState<ErrorView & { takeFocus?: boolean }>()
  const [editing, setEditing] = useState(false)
  const [completed, setCompleted] = useState<{ message: string; takeFocus: boolean }>()
  const [storageFailed, setStorageFailed] = useState(false)
  const [saveConfirmation, setSaveConfirmation] = useState<"unneeded" | "required" | "confirmed">("unneeded")
  const saveRequired = saveConfirmation === "required"
  const [pending, setPending] = useState(false)
  const [backup, setBackup] = useState(false)
  const [limited, setLimited] = useState(false)
  const [retainSeed, setRetainSeed] = useState(false)
  const [preview, setPreview] = useState<ResponseBody>()
  const [retryUpdate, setRetryUpdate] = useState(false)
  const [message, setMessage] = useState("")
  const [recoveryError, setRecoveryError] = useState(false)
  const [busy, setBusy] = useState("")
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)

  useEffect(() => {
    let active = true
    const takeFocus = revision > 0
    async function open() {
      const candidateHash = navigation.hash
      const previous = vault.get("form", id)
      const oldResponse = vault.get("response", id)
      const candidate = candidateHash ? parseFragment(candidateHash, "answer") : null
      const firstPart = candidateHash && !candidate ? parseFragment(candidateHash.split(".")[0], "answer") : null
      const fail = (failure: ErrorView, temporary = false) => {
        if (!active) return
        if (!temporary && candidateHash) dropFragment(navigation)
        setError({ ...failure, takeFocus })
      }
      if (candidateHash && !candidate && !firstPart) { fail({ error: "A2", code: "KEY_FORMAT_INVALID", retryOld: Boolean(previous) }); return }
      const formKey = candidate?.[0] ?? firstPart?.[0] ?? previous
      if (!formKey) { fail({ error: "A1" }); return }
      const result = await loadAnswer(id, formKey, api)
      if (!active) return
      const entry = readPending(vault, id, true) as AnswerPending | undefined
      const saved = candidateHash
        ? vault.confirmAnswerForm(id, formKey, Boolean(candidate && !candidate[1]), !("error" in result))
        : true
      if ("error" in result) {
        if (result.error === "A6" && entry) removePending({ event: "deleted" }, id, vault)
        fail({ ...result, retryOld: Boolean(candidateHash && previous) }, result.error === "A7")
        return
      }
      setStorageFailed(!saved)
      setLoaded(result)
      setBody(blankAnswer(result.form))
      if (entry) {
        savePending(vault, entry, id)
        const outcome = await confirmAnswer(result, entry, api)
        if (!active) return
        if (outcome === "registered") {
          const confirmed = finishAnswer(id, entry, saved, vault)
          setSaveConfirmation(confirmed ? "unneeded" : "required")
          setCompleted({ message: copy.answered, takeFocus })
        } else if (outcome === "deleted") {
          removePending({ event: "deleted" }, id, vault)
          fail({ error: "A6" })
          return
        } else {
          const draft = await openPendingAnswer(id, formKey, entry)
          if (!active) return
          setPreview(draft?.body)
          setPending(true)
          setMessage(!draft ? copy.unverified : outcome === "missing" ? copy.pendingAnswer : outcome === "offline" ? copy.unchecked : copy.unverified)
        }
        if (candidateHash && saved) dropFragment(navigation)
        return
      }
      if (candidateHash && !candidate) {
        fail({ error: "A5b", retryOld: Boolean(previous && oldResponse) })
        return
      }
      const responseSeed = candidateHash ? candidate?.[1] : oldResponse
      if (!responseSeed) {
        if (candidateHash && saved) dropFragment(navigation)
        return
      }
      if (!scheduleIdSchema.safeParse(responseSeed).success) { fail({ error: "A5b" }); return }
      const own = await loadOwn(result, responseSeed, api)
      if (!active) return
      if (!own.verified?.ok) {
        const failure = responseReadTransition(own.status, own.verified?.ok)
        if (failure) fail({ ...failure, retryOld: Boolean(candidateHash && previous && oldResponse) }, failure.error === "A5a")
        return
      }
      const responseSaved = candidateHash ? vault.save("response", id, responseSeed) : true
      setStorageFailed(!saved || !responseSaved)
      if (candidateHash) vault.remove("answered", id)
      if (candidateHash && saved && responseSaved) dropFragment(navigation)
      setBody(own.verified.value)
      setEditing(true)
      if (!candidateHash && vault.get("answered", id)) setCompleted({ message: copy.answered, takeFocus })
    }
    void open().catch(() => { if (active) setError({ error: "A7", takeFocus }) }).finally(() => { if (active) setOpening(false) })
    return () => { active = false }
  }, [id, revision, api, vault, navigation])

  function showError(failure: ErrorView | undefined) {
    setError(failure && { ...failure, takeFocus: true })
  }

  function complete(entry: AnswerPending, updated: boolean) {
    const saved = finishAnswer(id, entry, !storageFailed, vault)
    setSaveConfirmation(saved ? "unneeded" : "required")
    setPending(false)
    setRetainSeed(false)
    setBackup(false)
    setEditing(true)
    setCompleted({ message: updated ? copy.updated : copy.answered, takeFocus: true })
  }

  async function check(entry: AnswerPending, context: Loaded) {
    const outcome = await confirmAnswer(context, entry, api)
    if (outcome === "registered") complete(entry, false)
    if (outcome === "deleted") { removePending({ event: "deleted" }, id, vault); showError({ error: "A6" }) }
    if (outcome === "offline" || outcome === "unverified") {
      setRecoveryError(false)
      setMessage(outcome === "offline" ? copy.unchecked : copy.unverified)
    }
    return outcome
  }

  async function recoverUpdate(context: Loaded) {
    const key = vault.get("form", id)
    if (!key) { showError({ error: "A1" }); return }
    const newest = await loadAnswer(id, key, api)
    if ("error" in newest) {
      const { retry, ...failure } = updateResponseRecovery(newest)
      if (retry) { setRetryUpdate(true); setMessage(copy.lostUpdate) }
      else showError(failure)
      return
    }
    setRetryUpdate(false)
    const inherited = inheritAnswer(context.form, body, newest.form)
    setLoaded(newest)
    setBody(inherited.body)
    setAdded(inherited.added)
    showError(updateResponseRecovery())
  }

  async function send(entry: AnswerPending, proof: string, context: Loaded, update = false) {
    const formKey = vault.get("form", id)
    if (!formKey) { showError({ error: "A1" }); return }
    setBusy(copy.answering)
    setMessage("")
    try {
      const result = update
        ? await api.w3(id, entry.requestBody.response, proof, (await deriveRespondent(decodeSeed(entry.responseSeed))).signingKey)
        : await sendAnswer(id, formKey, entry, proof, api)
      if (update) {
        switch (updateResponseTransition(result)) {
          case "updated": complete(entry, true); break
          case "check_schedule": await recoverUpdate(context); break
          case "turnstile": setMessage(copy.rejected); break
          case "outdated": setMessage(copy.outdatedUpdate); break
          case "network": setMessage(copy.network); break
        }
        return
      }
      const decision = pendingWriteTransition("W2", result, entry.outcomeUnknown)
      setRecoveryError(false)
      setBackup(false)
      switch (decision.action) {
        case "registered": complete(entry, false); return
        case "deleted": removePending({ event: "deleted" }, id, vault); showError({ error: "A6" }); return
        case "unknown":
          savePending(vault, unknownOutcome(entry), id)
          setPending(true)
          setMessage(copy.unknown)
          return
        case "confirm":
          if (await check(entry, context) !== "missing") return
          setRecoveryError(decision.onMissing !== "pending" && decision.onMissing !== "changed")
          break
        case "reject":
          removePending({ event: "rejected", outcomeUnknown: entry.outcomeUnknown }, id, vault)
          setPending(false)
          break
        case "retain": break
      }
      const reason = "onMissing" in decision ? decision.onMissing : "reason" in decision ? decision.reason : undefined
      if (reason === "changed") {
        const newest = await loadAnswer(id, formKey, api)
        if ("error" in newest) {
          if (newest.error === "A6") removePending({ event: "deleted" }, id, vault)
          showError(newest)
          return
        }
        const previous = await openPendingAnswer(id, formKey, entry)
        if (!previous) { setMessage(copy.unverified); return }
        const inherited = inheritAnswer(previous.form, previous.body, newest.form)
        if (entry.outcomeUnknown) {
          const respondent = await deriveRespondent(decodeSeed(entry.responseSeed))
          const response = await createResponse(id, newest.record.organizerPublicKey.xWing, respondent, newest.form, newest.formVersion, inherited.body)
          const refreshed = { ...entry, requestBody: { response }, sourceSchedule: newest.record }
          savePending(vault, refreshed, id)
          setRetainSeed(true)
        }
        setLoaded(newest)
        setBody(inherited.body)
        setAdded(inherited.added)
        setPending(false)
        setBackup(false)
        setMessage(copy.changed)
        return
      }
      if (reason === "limit") { setLimited(true); setMessage(copy.limit); return }
      setMessage(reason === "turnstile" ? copy.rejected : reason === "pending" ? copy.pendingAnswer : copy.sendError)
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy(""); setToken(""); setReset(value => value + 1) }
  }

  async function submit() {
    if (!loaded || !token || pending || busy || limited || retryUpdate) return
    const normalized = responseBodySchema(loaded.form).safeParse({ ...body, name: normalizeText(body.name) })
    if (!normalized.success) return
    setBusy(copy.answering)
    try {
      const retained = retainSeed ? readPending(vault, id) as AnswerPending | undefined : undefined
      const responseSeed = (editing ? vault.get("response", id) : retained?.responseSeed) ?? encodeBase64url(randomSeed())
      const respondent = await deriveRespondent(decodeSeed(responseSeed))
      const response = await createResponse(id, loaded.record.organizerPublicKey.xWing, respondent, loaded.form, loaded.formVersion, normalized.data)
      const entry: AnswerPending = { kind: "organizer", responseSeed, responseId: respondent.responseId, requestBody: { response }, sourceSchedule: loaded.record, outcomeUnknown: retained?.outcomeUnknown ?? false }
      if (!editing) {
        setPreview(normalized.data)
        setPending(true)
        if (!savePending(vault, entry, id)) { setMessage(copy.backup); setBackup(true); return }
      }
      await send(entry, token, loaded, editing)
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy("") }
  }

  const responseUrl = (seed: string) => buildUrl(navigation.origin, id, "answer", [vault.get("form", id) ?? "", seed])

  if (error) return <ErrorState {...error}>
    {error.retryOld && <button className={buttonStyle.normal} onClick={() => { setError(undefined); setOpening(true); setLoaded(undefined); dropFragment(navigation); setRevision(revision + 1) }}>{copy.oldKey}</button>}
    {["A5a", "A7"].includes(error.error) && <button className={buttonStyle.normal} onClick={() => navigation.reload()}>{copy.reload}</button>}
    {error.error === "A6" && <a className={buttonStyle.link} href="/">{copy.newSchedule}</a>}
    {(error.error === "A5b" || error.error === "A8") && <button className={buttonStyle.normal} onClick={() => {
      vault.resetAnswer(id); dropFragment(navigation); setEditing(false); setError(undefined); setMessage("")
    }}>{copy.newAnswer}</button>}
  </ErrorState>
  if (!loaded || opening) return <CryptoProgress fullPage message={copy.loading} />
  const completionCard = () => <KeyUrlCard heading="h3" kind="response" buildUrl={() => responseUrl(vault.get("response", id) ?? "")} />
  if (completed) return <>
    <PageHeader title={loaded.form.title} verified />
    <div className="grid max-w-[52rem] grid-cols-1 gap-6">
      <div><CompletionHeading takeFocus={completed.takeFocus}>{completed.message}</CompletionHeading><p className="text-muted">{copy.answerCompletionNote}</p></div>
      {saveConfirmation === "unneeded" ? completionCard() : <SaveConfirmation confirmed={!saveRequired} done={() => {
        removePending({ event: "backup_confirmed" }, id, vault)
        setSaveConfirmation("confirmed")
      }}>
        {completionCard()}
      </SaveConfirmation>}
      {saveRequired && <p>{copy.backupProceed}</p>}
      <button className={buttonStyle.normal + " justify-self-start"} disabled={saveRequired} onClick={() => {
        vault.remove("answered", id); setCompleted(undefined); setSaveConfirmation("unneeded"); setEditing(true)
        const seed = vault.get("response", id)
        if (seed) {
          setBusy(copy.loading)
          void loadOwn(loaded, seed, api).then(result => {
            if (result.verified?.ok) setBody(result.verified.value)
            else showError(responseReadTransition(result.status, result.verified?.ok))
          }).catch(() => showError({ error: "A5a" })).finally(() => setBusy(""))
        }
      }}>{copy.backAnswer}</button>
    </div>
  </>

  const entry = pending ? readPending(vault, id) as AnswerPending | undefined : undefined
  const nameLength = countCodePoints(normalizeText(body.name))
  return <>
    <PageHeader title={loaded.form.title} verified />
    <h2>{editing ? copy.editAnswer : copy.answer}</h2>
    {editing && !storageFailed && !pending && <KeyUrlCard kind="response" heading="h3" compact buildUrl={() => responseUrl(vault.get("response", id) ?? "")} />}
    {storageFailed && !pending && <>
      <Banner kind="warning">{copy.storage}</Banner>
      {editing
        ? <KeyUrlCard kind="response" buildUrl={() => responseUrl(vault.get("response", id) ?? "")} />
        : <KeyUrlCard kind="answer" buildUrl={() => buildUrl(navigation.origin, id, "answer", [vault.get("form", id) ?? ""])} />}
    </>}
    {busy && <CryptoProgress message={busy} />}
    {pending && preview && <p>{copy.name} · {preview.name}</p>}
    {entry && <Recovery flow="W2" error={recoveryError} message={message || copy.loading} busy={Boolean(busy)}
      backup={backup ? { kind: "response", buildUrl: () => responseUrl((readPending(vault, id) as AnswerPending | undefined)?.responseSeed ?? "") } : undefined}
      check={!backup && !limited ? () => {
        setBusy(copy.loading)
        void check(entry, loaded).then(outcome => { if (outcome === "missing" && !recoveryError) setMessage(copy.pendingAnswer) }).catch(() => setMessage(copy.unchecked)).finally(() => setBusy(""))
      } : undefined}
      retry={!limited && !busy && message !== copy.unchecked && message !== copy.unverified ? proof => void send(entry, proof, loaded) : undefined}
      discard={() => { removePending({ event: "discarded" }, id, vault); setRecoveryError(false); setPending(false); setRetainSeed(false); setBackup(false); setMessage(""); setBody(blankAnswer(loaded.form)); setAdded(new Set()) }} />}
    {!pending && <form className="space-y-[.85rem]" onSubmit={event => { event.preventDefault(); void submit() }}>
      <fieldset disabled={Boolean(busy)} aria-busy={Boolean(busy)} className="space-y-[.85rem]">
        {message === copy.changed && <Banner kind="warning" takeFocus><strong>{message}</strong></Banner>}
        <NameField value={body.name} onChange={name => setBody({ ...body, name })} />
        <AnswerGrid form={loaded.form} body={body} added={added} onChange={(answers, changed) => {
          setBody({ ...body, answers }); setAdded(new Set([...added].filter(index => !changed.includes(index))))
        }} />
        <TurnstileField flow={editing ? "W3" : "W2"} disabled={Boolean(busy)} onToken={setToken} reset={reset} />
        {message && message !== copy.changed && <Banner kind="error">{message}</Banner>}
        <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4 max-md:[&>button]:w-full">
          {nameLength === 0 && <p className="text-sm text-muted">{copy.nameRequired}</p>}
          <button className={buttonStyle.primary} disabled={!token || nameLength < 1 || nameLength > 10 || limited || retryUpdate}>
            {editing ? copy.updateSubmit : copy.answerSubmit}
          </button>
        </footer>
      </fieldset>
      {retryUpdate && <button className={buttonStyle.normal} type="button" disabled={Boolean(busy)} onClick={() => {
        setBusy(copy.loading)
        void recoverUpdate(loaded).finally(() => setBusy(""))
      }}>{copy.retryCheck}</button>}
      {message === copy.outdatedUpdate && <button className={buttonStyle.normal} type="button" onClick={() => navigation.reload()}>{copy.reload}</button>}
    </form>}
  </>
}
