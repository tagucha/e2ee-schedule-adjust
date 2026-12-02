import { buttonStyle, inputStyle } from "./controlStyles"
import { useRuntime } from "../runtime"
import { useId, useRef, useState } from "react"
import { sharedCopy } from "../copy/shared"
import { copy, restoreErrors, urlCopy } from "../copy"
import { parseRestoreUrl } from "../keys/vault"

export function KeyRestoreForm({ id, open, shared = false }: { id: string; shared?: boolean; open: (seed: string) => Promise<string | undefined> }) {
  const { navigation } = useRuntime()
  const messageId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return <form className="space-y-[.85rem]" noValidate onSubmit={event => {
    event.preventDefault()
    const result = parseRestoreUrl(field.current?.value ?? "", navigation.origin, id, shared ? "shared-admin" : "edit")
    if ("error" in result) { setError(shared && ["url", "origin", "path"].includes(result.error) ? sharedCopy.restoreWrongType : restoreErrors[result.error]); return }
    setError("")
    setBusy(true)
    void open(result.key).then(message => { setError(message ?? ""); setBusy(false) })
  }}>
    <label className="text-label leading-[1.4] text-muted" htmlFor={messageId + "-url"}>{shared ? urlCopy.delete.label : copy.url}</label>
    <div className="flex max-w-[36rem] flex-wrap gap-[.35rem] max-xs:[&>button]:grow"><input className={inputStyle + " min-w-0 flex-[1_1_10rem] max-xs:basis-full"} id={messageId + "-url"} type="url" required autoComplete="off" spellCheck={false}
      ref={field} onChange={() => setError("")}
      disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? messageId : undefined} />
    <button className={buttonStyle.normal} disabled={busy}>{busy ? copy.restoreChecking : copy.restore}</button></div>
    {error && <p className="text-sm text-error-fg" id={messageId} role="alert">{error}</p>}
  </form>
}
