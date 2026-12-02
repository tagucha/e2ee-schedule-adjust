import { useState } from "react"
import type { ReactNode } from "react"
import { copy } from "../copy"
import { Banner, Dialog, DialogActions, KeyUrlCard } from "./common"
import { TurnstileField } from "./TurnstileField"

export function Recovery({ message, check, retry, discard, busy, flow, backup, error = false }: {
  message: string; check?: () => void; retry?: (token: string) => void; discard: () => void; busy: boolean; error?: boolean; flow: "W1" | "W2";
  backup?: { kind: "admin" | "response"; buildUrl(): string };
}) {
  const [token, setToken] = useState("")
  const [saved, setSaved] = useState(false)
  const [reset, setReset] = useState(0)
  return <section className="recovery">
    <Banner kind={error ? "error" : "warning"} announce={false}>
      <strong role={error ? "alert" : undefined}>{message}</strong>
    </Banner>
    {backup && <>
      <KeyUrlCard {...backup} draft />
      <div>
        <label><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />{copy.backupChecked}</label>
        {!saved && <p>{copy.backupFirst}</p>}
      </div>
    </>}
    {retry && <fieldset className="form-body" disabled={busy || Boolean(backup && !saved)}>
      <TurnstileField flow={flow} disabled={busy || Boolean(backup && !saved)} reset={reset} onToken={setToken} />
      <button type="button" disabled={!token} onClick={() => { retry(token); setToken(""); setReset(reset + 1) }}>{backup ? (flow === "W1" ? copy.createSubmit : copy.answerSubmit) : copy.resend}</button>
    </fieldset>}
    <div className="actions">
      {check && <button type="button" disabled={busy} onClick={check}>{copy.checkResult}</button>}
      {!busy && <Dialog title={copy.discard} trigger={copy.discard}
        actions={close => <DialogActions close={close}><button type="button" className="btn-d" onClick={() => { close(); discard() }}>{copy.discard}</button></DialogActions>}>
        <p>{copy.discardConfirm}</p>
      </Dialog>}
    </div>
  </section>
}

export function SaveConfirmation({ confirmed, done, children }: {
  confirmed: boolean; done: () => void; children: ReactNode;
}) {
  return <div>
    <Banner kind={confirmed ? "success" : "warning"}>{confirmed ? copy.backupDone : copy.backupAfter}</Banner>
    {children}
    <label tabIndex={-1}><input type="checkbox" checked={confirmed} disabled={confirmed} onChange={event => {
      if (!event.target.checked) return
      event.target.closest("label")?.focus()
      done()
    }} />{copy.backupChecked}</label>
  </div>
}
