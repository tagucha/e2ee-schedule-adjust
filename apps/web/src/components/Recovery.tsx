import { buttonStyle, checkboxLabelStyle } from "./controlStyles"
import { useState } from "react"
import type { ReactNode } from "react"
import { sharedCopy } from "../copy/shared"
import { copy } from "../copy"
import { Banner, Dialog, DialogActions, KeyUrlCard } from "./common"
import { TurnstileField } from "./TurnstileField"

export function Recovery({ message, check, retry, discard, busy, flow, backup, error = false }: {
  message: string; check?: () => void; retry?: (token: string) => void; discard: () => void; busy: boolean; error?: boolean; flow: "W1" | "W2" | "W3";
  backup?: { kind: "admin" | "response" | "delete" | "sharedResponse"; buildUrl(): string };
}) {
  const [token, setToken] = useState("")
  const [saved, setSaved] = useState(false)
  const [reset, setReset] = useState(0)
  return <section className="grid gap-[.85rem]">
    <Banner kind={error ? "error" : "warning"} announce={false}>
      <strong role={error ? "alert" : undefined}>{message}</strong>
    </Banner>
    {backup && <>
      <KeyUrlCard {...backup} draft />
      <div>
        <label className={checkboxLabelStyle}><input className="size-[1.1rem] flex-none accent-ink" type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />{copy.backupChecked}</label>
        {!saved && <p>{copy.backupFirst}</p>}
      </div>
    </>}
    {retry && <fieldset className="space-y-[.85rem]" disabled={busy || Boolean(backup && !saved)}>
      <TurnstileField flow={flow} disabled={busy || Boolean(backup && !saved)} reset={reset} onToken={setToken} />
      <button className={buttonStyle.normal} type="button" disabled={!token} onClick={() => { retry(token); setToken(""); setReset(reset + 1) }}>{backup ? (flow === "W1" ? copy.createSubmit : flow === "W3" ? copy.updateSubmit : copy.answerSubmit) : copy.resend}</button>
    </fieldset>}
    <div className="flex flex-wrap items-center gap-2">
      {check && <button className={buttonStyle.normal} type="button" disabled={busy} onClick={check}>{copy.checkResult}</button>}
      {!busy && <Dialog title={copy.discard} trigger={copy.discard}
        actions={close => <DialogActions close={close}><button type="button" className={buttonStyle.danger} onClick={() => { close(); discard() }}>{copy.discard}</button></DialogActions>}>
        <p>{copy.discardConfirm}</p>
      </Dialog>}
    </div>
  </section>
}

export function SaveConfirmation({ confirmed, done, children, shared = false }: {
  confirmed: boolean; shared?: boolean; done: () => void; children: ReactNode;
}) {
  return <div className="grid gap-3">
    <Banner kind={confirmed ? "success" : "warning"}>{confirmed ? copy.backupDone : shared ? <><strong className="block">{sharedCopy.saveWarning}</strong>{sharedCopy.saveUnavailable}</> : copy.backupAfter}</Banner>
    {children}
    <label className={checkboxLabelStyle} tabIndex={-1}><input className="size-[1.1rem] flex-none accent-ink" type="checkbox" checked={confirmed} disabled={confirmed} onChange={event => {
      if (!event.target.checked) return
      event.target.closest("label")?.focus()
      done()
    }} />{copy.backupChecked}</label>
  </div>
}
