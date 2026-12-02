import { useEffect, useState } from "react"
import { createSharedResponse, decodeSeed, deriveSharedEditToken, encodeBase64url } from "@sa/crypto"
import { MAX_RESPONSES, normalizeText, responseBodySchema } from "@sa/shared"
import { copy } from "../copy"
import { errors } from "../copy/errors"
import { sharedCopy } from "../copy/shared"
import { matchesSharedPending, verifySharedPending, parseBoard, sharedAnswerPath, sharedResultsPath, useSharedBoard } from "../flows/shared"
import { buildUrl } from "../keys/vault"
import { readPending, savePending, unknownOutcome } from "../pending/pending"
import type { SharedAnswerPending } from "../pending/pending"
import { useRuntime } from "../runtime"
import { blankAnswer } from "../schedule/grid"
import { AnswerGrid } from "../components/ResponseGrid"
import { Banner, CompletionHeading, CryptoProgress, ErrorState, KeyUrlCard, PageHeader } from "../components/common"
import { NameField } from "../components/NameField"
import { Recovery, SaveConfirmation } from "../components/Recovery"
import { TurnstileField } from "../components/TurnstileField"
import { buttonStyle } from "../components/controlStyles"

type Board = Exclude<NonNullable<ReturnType<typeof useSharedBoard>["loaded"]>, { error: unknown }>

export function SharedAnswerPage({ id }: { id: string }) {
  const { navigation } = useRuntime()
  const admin = new URLSearchParams(navigation.search).get("from") === "admin"
  const { loaded } = useSharedBoard(id, admin, true)
  if (!loaded) return <CryptoProgress fullPage message={copy.loading} />
  if ("error" in loaded) return <ErrorState error={loaded.error}>
    {loaded.error === "A7" && <button className={buttonStyle.normal} onClick={() => navigation.reload()}>{copy.reload}</button>}
  </ErrorState>
  return <SharedAnswerForm id={id} board={loaded} />
}

function SharedAnswerForm({ id, board }: { id: string; board: Board }) {
  const { api, vault, navigation } = useRuntime()
  const [body, setBody] = useState(() => board.own ?? blankAnswer(board.form))
  const [editSeed, setEditSeed] = useState(board.editSeed)
  const [limited, setLimited] = useState(board.atLimit)
  const [token, setToken] = useState("")
  const [reset, setReset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [deleted, setDeleted] = useState(false)
  const [backup, setBackup] = useState(false)
  const [pending, setPending] = useState(() => {
    const entry = readPending(vault, id, true, true)
    return entry?.kind === "shared" && "editing" in entry ? entry : undefined
  })
  const [completed, setCompleted] = useState<{ entry: SharedAnswerPending; saved: boolean; confirmed: boolean }>()
  const editing = Boolean(editSeed && board.own)
  const blocked = limited && !editing
  const validBody = responseBodySchema(board.form).safeParse({ ...body, name: normalizeText(body.name) })
  const editUrl = (seed: string) => buildUrl(navigation.origin, id, "shared", [board.shareKey, seed])
  const back = () => navigation.assign(sharedResultsPath(id, board))

  function complete(entry: SharedAnswerPending) {
    const saved = vault.save("shared-response", id, entry.editSeed)
    if (saved) vault.remove("pending-shared-answer", id)
    setPending(undefined)
    setCompleted({ entry, saved, confirmed: false })
  }

  useEffect(() => {
    if (!pending?.outcomeUnknown) return
    if (!matchesSharedPending(board.rawResponses, pending)) return
    let active = true
    void (async () => {
      const verified = await verifySharedPending(id, board, pending)
      if (!active) return
      if (!verified) { setMessage(copy.unverified); return }
      const saved = vault.save("shared-response", id, pending.editSeed)
      if (saved) vault.remove("pending-shared-answer", id)
      setPending(undefined)
      setCompleted({ entry: pending, saved, confirmed: false })
    })().catch(() => { if (active) setMessage(copy.unverified) })
    return () => { active = false }
  }, [board, id, pending, vault])

  async function check(entry: SharedAnswerPending) {
    const result = await api.getSharedBoard(id, board.joinToken)
    const current = result.ok ? parseBoard(result.value) : undefined
    if (result.status === 404) {
      vault.removeSchedule(id)
      setDeleted(true)
      return
    }
    if (!current || current.schedule.scheduleId !== id) {
      setMessage(copy.unchecked)
      return
    }
    setLimited(current.responses.length >= MAX_RESPONSES)
    if (!await verifySharedPending(id, board, entry)) setMessage(copy.unverified)
    else if (matchesSharedPending(current.responses, entry)) complete(entry)
    else setMessage(entry.editing ? copy.lostSave : copy.pendingAnswer)
  }

  async function send(entry: SharedAnswerPending, proof: string) {
    setBusy(true)
    try {
      const { response, editVerifier } = entry.requestBody
      if (!await verifySharedPending(id, board, entry)) {
        setMessage(copy.unverified)
        return
      }
      setBackup(false)
      const result = entry.editing
        ? await api.updateSharedResponse(id, response, proof, encodeBase64url(await deriveSharedEditToken(decodeSeed(entry.editSeed))))
        : await api.createSharedResponse(id, response, proof, board.joinToken, editVerifier)
      if (result.ok && result.status === (entry.editing ? 200 : 201)) complete(entry)
      else if (result.status === 404 && !entry.editing) {
        vault.removeSchedule(id)
        setDeleted(true)
      } else if (result.ok || result.status === 0 || result.status >= 500 || result.code === "already_exists" || entry.outcomeUnknown) {
        const unknown = unknownOutcome(entry)
        savePending(vault, unknown, id)
        setPending(unknown)
        await check(unknown)
      } else if (result.code === "turnstile_failed") setMessage(copy.rejected)
      else {
        vault.remove("pending-shared-answer", id)
        setPending(undefined)
        if (result.code === "response_limit_reached") setLimited(true)
        setMessage(result.status === 404 ? errors[entry.editing ? "A5b" : "A6"][0] : result.code === "response_limit_reached" ? "" : copy.sendError)
      }
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy(false); setToken(""); setReset(value => value + 1) }
  }

  async function submit() {
    if (busy || !token || !validBody.success || blocked) return
    setBusy(true)
    setMessage("")
    try {
      const created = await createSharedResponse(id, board.shareKey, board.form, validBody.data, editSeed ? decodeSeed(editSeed) : undefined)
      const entry: SharedAnswerPending = { kind: "shared", editing, editSeed: created.editSeed, responseId: created.response.responseId,
        sourceSchedule: board.record, requestBody: { response: created.response, editVerifier: created.editVerifier }, outcomeUnknown: false }
      setPending(entry)
      if (savePending(vault, entry, id)) await send(entry, token)
      else { setBackup(true); setMessage(copy.backup) }
    } catch { setMessage(copy.cryptoError) }
    finally { setBusy(false) }
  }

  if (deleted) return <ErrorState error="A6" takeFocus />

  if (completed) {
    const { entry, saved, confirmed } = completed
    const locked = !saved && !confirmed
    const card = <KeyUrlCard kind="sharedResponse" buildUrl={() => editUrl(entry.editSeed)} />
    return <>
      <PageHeader shared title={board.form.title} />
      <section className="grid max-w-[52rem] gap-4">
        <div><CompletionHeading takeFocus>{entry.editing ? copy.updated : copy.answered}</CompletionHeading>
          <p className="text-muted">{sharedCopy.answerCompleted}</p></div>
        {saved ? card : <SaveConfirmation shared confirmed={confirmed} done={() => {
          vault.remove("pending-shared-answer", id)
          setCompleted({ ...completed, confirmed: true })
        }}>{card}</SaveConfirmation>}
        {locked && <p>{copy.backupProceed}</p>}
        <nav className="flex flex-wrap justify-end gap-2 border-t border-line pt-4 max-md:flex-col-reverse">
          <button className={buttonStyle.normal} disabled={locked}
            onClick={() => navigation.assign(sharedAnswerPath(id, board, false, saved ? undefined : entry.editSeed))}>{copy.editAnswer}</button>
          <button className={buttonStyle.primary} disabled={locked} onClick={back}>{sharedCopy.back}</button>
        </nav>
      </section>
    </>
  }

  return <>
    <button className={buttonStyle.normal + " justify-self-start"} type="button" onClick={back}>← {sharedCopy.back}</button>
    <PageHeader shared title={board.form.title} />
    {pending ? <Recovery flow={pending.editing ? "W3" : "W2"} busy={busy}
      message={message || (pending.editing ? copy.lostSave : copy.pendingAnswer)}
      backup={backup ? { kind: "sharedResponse", buildUrl: () => editUrl(pending.editSeed) } : undefined}
      check={!backup ? () => {
        setBusy(true)
        void check(pending).catch(() => setMessage(copy.unchecked)).finally(() => setBusy(false))
      } : undefined}
      retry={limited && !pending.editing ? undefined : proof => void send(pending, proof)}
      discard={() => { vault.remove("pending-shared-answer", id); setPending(undefined); setMessage(""); setBackup(false) }} />
      : editSeed && !editing ? <Banner kind="error">
        <strong className="block">{errors.A5b[0]}</strong>
        {!blocked && <><p>{errors.A5b[1]}</p><button type="button" className={buttonStyle.normal} onClick={() => {
          setEditSeed(undefined)
          setBody(blankAnswer(board.form))
        }}>{copy.newAnswer}</button></>}
      </Banner> : <form className="min-w-0" onSubmit={event => { event.preventDefault(); void submit() }}>
        <fieldset disabled={busy} aria-busy={busy} className="grid min-w-0 gap-4">
          {editing && editSeed && <KeyUrlCard compact kind="sharedResponse" buildUrl={() => editUrl(editSeed)} />}
          <NameField shared value={body.name} onChange={name => setBody({ ...body, name })} />
          <section className="grid min-w-0 gap-2" aria-labelledby="shared-answer-grid">
            <h2 id="shared-answer-grid">{copy.answerCount}</h2>
            <AnswerGrid form={board.form} body={body} added={new Set()} onChange={answers => setBody({ ...body, answers })} />
          </section>
          <TurnstileField flow={editing ? "W3" : "W2"} reset={reset} disabled={busy || blocked} onToken={setToken} />
          {busy && <CryptoProgress message={copy.answering} />}
          {message && <Banner kind="error">{message}</Banner>}
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
            <button className={buttonStyle.primary} disabled={!token || !validBody.success || blocked}
              aria-describedby={blocked ? "shared-answer-cap" : undefined}>{editing ? copy.updateSubmit : copy.answerSubmit}</button>
          </footer>
        </fieldset>
      </form>}
    {blocked && <p id="shared-answer-cap" role="status" className="text-sm text-muted">{sharedCopy.cap}</p>}
  </>
}
