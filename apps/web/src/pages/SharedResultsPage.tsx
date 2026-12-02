import { useEffect, useState } from "react"
import { decodeSeed, deriveSharedDeleteToken, encodeBase64url } from "@sa/crypto"
import { copy, countLabel } from "../copy"
import { sharedCopy } from "../copy/shared"
import { loadSharedBoard, sharedAnswerPath, useSharedBoard } from "../flows/shared"
import { deleteScheduleTransition } from "../flows/transitions"
import { useRuntime } from "../runtime"
import { buildUrl, parseFragment } from "../keys/vault"
import { CryptoProgress, ErrorState, ExcludedResponsesBanner, KeyUrlCard, PageHeader } from "../components/common"
import { KeyRestoreForm } from "../components/KeyRestoreForm"
import { DeleteScheduleDialog } from "../components/DeleteScheduleDialog"
import { ResultGrid } from "../components/ResponseGrid"
import { buttonStyle } from "../components/controlStyles"

export function SharedResultsPage({ id, admin }: { id: string; admin: boolean }) {
  const runtime = useRuntime()
  const { navigation, api, vault } = runtime
  const { loaded, setLoaded } = useSharedBoard(id, admin, false)
  const [editLink] = useState(() => !admin && parseFragment(navigation.hash, "shared")?.[1])
  const [token, setToken] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState("")
  const [reset, setReset] = useState(0)

  useEffect(() => {
    if (editLink && loaded && !("error" in loaded)) {
      const saved = loaded.own && !navigation.hash
      navigation.assign(sharedAnswerPath(id, loaded, false, saved ? undefined : editLink))
    }
  }, [editLink, id, loaded, navigation])

  async function remove(seed: string, close: () => void) {
    setDeleting(true)
    setError("")
    try {
      const deleteToken = encodeBase64url(await deriveSharedDeleteToken(decodeSeed(seed)))
      const result = await api.deleteSharedSchedule(id, token, deleteToken)
      const action = deleteScheduleTransition(result)
      if (action === "deleted") {
        vault.removeSchedule(id)
        close()
        navigation.assign("/")
      } else setError(result.status === 401 ? sharedCopy.deleteAuth : action === "turnstile" ? copy.rejected : copy.network)
    } catch { setError(copy.network) }
    finally { setDeleting(false); setToken(""); setReset(value => value + 1) }
  }

  if (!loaded) return <CryptoProgress fullPage message={copy.loading} />
  if ("error" in loaded) return <ErrorState error={loaded.error}>
    {admin && ["SA1", "SA2", "SA3"].includes(loaded.error) && <KeyRestoreForm id={id} shared open={async seed => {
      try {
        const result = await loadSharedBoard(id, true, false, runtime, seed)
        if ("error" in result) return result.error === "A7" ? copy.network : sharedCopy.restoreInvalid
        if (!result.keySaved) navigation.assign(buildUrl(navigation.origin, id, "shared-admin", [seed]))
        else setLoaded(result)
      } catch { return copy.network }
    }} />}
    {loaded.error === "A7" && <button className={buttonStyle.normal} onClick={() => navigation.reload()}>{copy.reload}</button>}
  </ErrorState>
  if (editLink) return <CryptoProgress fullPage message={copy.loading} />
  const { adminSeed, form, responses, own, atLimit, shareKey, rawResponses, excluded } = loaded
  const { origin } = navigation
  return <>
    <PageHeader shared title={form.title} subtitle={`${adminSeed ? sharedCopy.adminPrefix : ""}${copy.answerCount} ${countLabel(rawResponses.length)}`} />
    <section className="grid gap-2">
      <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(min(100%,24rem),1fr))]">
        <KeyUrlCard compact kind="share" buildUrl={() => buildUrl(origin, id, "shared", [shareKey])} />
        {adminSeed && <KeyUrlCard compact kind="delete" buildUrl={() => buildUrl(origin, id, "shared-admin", [adminSeed])} />}
      </div>
      {adminSeed && <p className="text-sm text-muted">{copy.bookmark}</p>}
    </section>
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2 max-xs:flex-col">
        {own ? <>
          <button className={buttonStyle.primary} onClick={() => navigation.assign(sharedAnswerPath(id, loaded))}>{copy.editAnswer}</button>
          {!atLimit && <button className={buttonStyle.normal} onClick={() => navigation.assign(sharedAnswerPath(id, loaded, true))}>{copy.newAnswer}</button>}
        </> : <button className={buttonStyle.primary} disabled={atLimit} aria-describedby={atLimit ? "shared-cap" : undefined}
          onClick={() => navigation.assign(sharedAnswerPath(id, loaded, true))}>{copy.answer}</button>}
      </div>
      {atLimit && <p id="shared-cap" role="status" className="text-sm text-muted">{sharedCopy.cap}</p>}
    </div>
    <ExcludedResponsesBanner counts={excluded} />
    {responses.length ? <ResultGrid shared form={form} responses={responses} own={own} /> : <section className="grid gap-2">
      <h2 className="border-b border-line pb-2">{sharedCopy.results}</h2>
      <p>{rawResponses.length ? copy.noDisplay : copy.noAnswers}</p>
    </section>}
    {adminSeed && <footer className="flex justify-end border-t border-line pt-4">
      <DeleteScheduleDialog shared active={deleting} deleting={deleting} error={error} token={token} reset={reset}
        onToken={setToken} onDelete={close => void remove(adminSeed, close)} />
    </footer>}
  </>
}
