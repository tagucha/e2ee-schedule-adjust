import { copy } from "../copy"
import { Banner, CryptoProgress, Dialog } from "./common"
import { TurnstileField } from "./TurnstileField"

export function DeleteScheduleDialog({ active, deleting, error, token, reset, onToken, onDelete }: {
  active: boolean; deleting: boolean; error: string; token: string; reset: number;
  onToken: (token: string) => void; onDelete: (close: () => void) => void
}) {
  return <Dialog title={copy.remove} trigger={copy.remove} triggerClass="danger" busy={deleting}>{close => <>
    <p>{copy.removeConfirm}</p>
    {deleting && <CryptoProgress message={copy.deleting} />}
    <fieldset disabled={active} aria-busy={active} className="form-body">
      <TurnstileField flow="W5" disabled={active} onToken={onToken} reset={reset} />
      {error && <Banner kind="error">{error}</Banner>}
      <button type="button" className="danger" disabled={!token} onClick={() => onDelete(close)}>{copy.remove}</button>
    </fieldset>
  </>}</Dialog>
}
