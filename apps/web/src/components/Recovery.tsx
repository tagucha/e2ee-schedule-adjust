import { useState } from "react"
import { copy } from "../copy"
import { Banner, Dialog, KeyUrlCard } from "./common"
import { TurnstileField } from "./TurnstileField"

export function Recovery({ message, check, retry, discard, busy, flow, backup, error = false }: {
  message: string; check?: () => void; retry?: (token: string) => void; discard: () => void; busy: boolean; error?: boolean; flow: "W1" | "W2";
  backup?: { kind: "admin" | "response"; buildUrl(): string };
}) {
  const [token, setToken] = useState("")
  const [saved, setSaved] = useState(false)
  const [reset, setReset] = useState(0)
  return <section>
    <Banner kind={error ? "error" : "warning"}>{message}</Banner>
    {backup && <>
      <KeyUrlCard {...backup} draft />
      <label><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />{copy.backupChecked}</label>
      {!saved && <p>{copy.backupFirst}</p>}
    </>}
    {retry && <fieldset disabled={busy || Boolean(backup && !saved)}>
      <TurnstileField flow={flow} disabled={busy || Boolean(backup && !saved)} reset={reset} onToken={setToken} />
      <button type="button" disabled={!token} onClick={() => { retry(token); setToken(""); setReset(reset + 1) }}>{backup ? (flow === "W1" ? copy.createSubmit : copy.answerSubmit) : copy.resend}</button>
    </fieldset>}
    <div className="actions">
      {check && <button type="button" disabled={busy} onClick={check}>{copy.checkResult}</button>}
      {!busy && <Dialog title={copy.discard} trigger={copy.discard}>{close => <>
        <p>{copy.discardConfirm}</p><button type="button" onClick={() => { close(); discard() }}>{copy.discard}</button>
      </>}</Dialog>}
    </div>
  </section>
}

export function SaveConfirmation({ done }: { done: () => void }) {
  return <div>
    <Banner kind="warning">{copy.backupAfter}</Banner>
    <label><input type="checkbox" onChange={event => { if (event.target.checked) done() }} />{copy.backupChecked}</label>
  </div>
}
