import { buttonStyle } from "./controlStyles"
import { copy } from "../copy"
import { Banner, CryptoProgress, Dialog, DialogActions } from "./common"
import { TurnstileField } from "./TurnstileField"

export function DeleteScheduleDialog({ active, deleting, error, token, reset, onToken, onDelete }: {
  active: boolean; deleting: boolean; error: string; token: string; reset: number;
  onToken: (token: string) => void; onDelete: (close: () => void) => void
}) {
  return <Dialog title={copy.remove} trigger={copy.remove} triggerVariant="primary" busy={deleting}
    actions={close => <DialogActions close={close} busy={deleting}>
      <button type="button" className={buttonStyle.danger} disabled={active || !token} onClick={() => onDelete(close)}>{copy.remove}</button>
    </DialogActions>}>
    <p>{copy.removeConfirm}</p>
    {deleting && <CryptoProgress message={copy.deleting} />}
    <fieldset disabled={active} aria-busy={active} className="space-y-[.85rem]">
      <TurnstileField flow="W5" disabled={active} onToken={onToken} reset={reset} />
      {error && <Banner kind="error">{error}</Banner>}
    </fieldset>
  </Dialog>
}
