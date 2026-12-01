import { useRuntime } from "../runtime"
import { useId, useRef, useState } from "react"
import { copy, restoreErrors } from "../copy"
import { parseRestoreUrl } from "../keys/vault"

export function KeyRestoreForm({ id, open }: { id: string; open: (seed: string) => Promise<string | undefined> }) {
  const { navigation } = useRuntime()
  const messageId = useId()
  const field = useRef<HTMLInputElement>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return <form noValidate onSubmit={event => {
    event.preventDefault()
    const result = parseRestoreUrl(field.current?.value ?? "", navigation.origin, id)
    if ("error" in result) { setError(restoreErrors[result.error]); return }
    setError("")
    setBusy(true)
    void open(result.key).then(message => { setError(message ?? ""); setBusy(false) })
  }}>
    <label>{copy.url}<input type="url" required autoComplete="off" spellCheck={false}
      ref={field} onChange={() => setError("")}
      disabled={busy} aria-invalid={Boolean(error)} aria-describedby={error ? messageId : undefined} /></label>
    {error && <p id={messageId} role="alert">{error}</p>}
    <button disabled={busy}>{busy ? copy.restoreChecking : copy.restore}</button>
  </form>
}
