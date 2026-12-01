import { useEffect, useId, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Check, CircleX, Copy, Eye, EyeOff, Info, KeyRound, Link, Link2Off, Lock, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react"
import { copy, excluded, exclusionLabels, maskedUrlLabel, securityLabel, urlCopy } from "../copy"
import { errors } from "../copy/errors"
import type { ErrorId } from "../copy/errors"
import * as security from "../copy/securityDetail"

const icons = { Check, CircleX, Copy, Eye, EyeOff, Info, KeyRound, Link, Link2Off, Lock, ShieldAlert, ShieldCheck, TriangleAlert }
export function Icon({ name, size = 16 }: { name: keyof typeof icons; size?: 16 | 20 }) {
  const Glyph = icons[name]
  return <Glyph size={size} strokeWidth={1.5} aria-hidden="true" />
}

const bannerIcon = { info: "Info", warning: "TriangleAlert", error: "CircleX", success: "Check" } as const

export function Banner({ kind = "info", children, takeFocus = false }: {
  kind?: "info" | "warning" | "error" | "success"; children: ReactNode; takeFocus?: boolean;
}) {
  const banner = useRef<HTMLDivElement>(null)
  useEffect(() => { if (takeFocus) banner.current?.focus() }, [takeFocus])
  return <div className={`banner ${kind}`} ref={banner} tabIndex={takeFocus ? -1 : undefined}
    role={kind === "error" ? "alert" : kind === "success" ? "status" : undefined}>
    <Icon size={20} name={bannerIcon[kind]} />
    <div>{children}</div>
  </div>
}

export function ExcludedResponsesBanner({ counts }: { counts: Partial<Record<keyof typeof exclusionLabels, number>> }) {
  const entries = new Map<string, number>()
  for (const key of Object.keys(exclusionLabels) as (keyof typeof exclusionLabels)[]) {
    const count = counts[key]
    if (count) entries.set(exclusionLabels[key], (entries.get(exclusionLabels[key]) ?? 0) + count)
  }
  const total = [...entries.values()].reduce((a, b) => a + b, 0)
  return total > 0 && <Banner kind="warning"><strong>{excluded(total)}</strong><ul>
    {[...entries].map(([label, count]) => <li key={label}>{label} {count}</li>)}
  </ul></Banner>
}

export function Dialog({ title, busy = false, trigger, triggerLabel, children }: {
  title: string; busy?: boolean; trigger: string; triggerLabel?: string; children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  const dialogId = id + "-dialog"
  const close = () => {
    const dialog = document.getElementById(dialogId)
    if (dialog instanceof HTMLDialogElement) dialog.close()
  }
  return <>
    <button type="button" aria-label={triggerLabel} onClick={() => { setOpen(true); ref.current?.showModal() }}>{trigger}</button>
    <dialog id={dialogId} ref={ref} aria-labelledby={id} onClose={() => setOpen(false)} onCancel={event => { if (busy) event.preventDefault() }}>
      <h2 id={id}>{title}</h2>
      <button type="button" autoFocus disabled={busy} onClick={close}>{copy.cancel}</button>
      {open && children(close)}
    </dialog>
  </>
}

export function SecurityBadge({ verified = false }: { verified?: boolean }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const label = verified ? copy.verified : copy.encrypted

  function close(returnFocus: boolean) {
    if (panel.current?.matches(":popover-open")) panel.current.hidePopover()
    setOpen(false)
    if (returnFocus) button.current?.focus()
  }

  return <div className="security" onKeyDown={event => {
    if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true) }
  }}>
    <button ref={button} type="button" aria-expanded={open} aria-controls={id}
      aria-label={securityLabel(label)} onClick={() => {
        const element = panel.current
        if (!element || !button.current) return
        if (open) { close(false); return }
        const anchor = button.current.getBoundingClientRect()
        const margin = 12
        const width = Math.min(352, window.innerWidth - 2 * margin)
        element.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px"
        element.style.top = Math.min(anchor.bottom + 4, window.innerHeight / 2) + "px"
        element.showPopover()
        setOpen(true)
        heading.current?.focus()
      }}><Icon name={verified ? "ShieldCheck" : "Lock"} />{label}</button>
    <section ref={panel} id={id} className="security-panel" popover="auto" role="dialog"
      aria-labelledby={id + "-heading"} onToggle={event => setOpen(event.newState === "open")}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) close(false)
      }}>
      <h2 id={id + "-heading"} ref={heading} tabIndex={-1}>{copy.securityHeading}</h2>
      <button type="button" onClick={() => close(true)}>{copy.close}</button>
      <p>{security.protection}</p>{verified && <p>{security.verification}</p>}
      <details><summary>{copy.detail}</summary><p>{security.technical}</p></details>
    </section>
  </div>
}

export function KeyUrlCard({ kind, buildUrl, compact = false, draft = false }: {
  kind: keyof typeof urlCopy; buildUrl: () => string; compact?: boolean; draft?: boolean;
}) {
  const [visible, setVisible] = useState(kind === "answer")
  const [status, setStatus] = useState("")
  const [selectOnReveal, setSelectOnReveal] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const text = useRef<HTMLElement>(null)
  const id = useId()
  function selectUrl() {
    if (!text.current) return
    text.current.focus()
    const range = document.createRange()
    range.selectNodeContents(text.current)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
  useEffect(() => { if (visible && selectOnReveal) selectUrl() }, [visible, selectOnReveal])
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(buildUrl())
      setStatus(copy.copied)
    } catch {
      setStatus(visible ? copy.copyVisibleFailed : copy.copyFailed)
      if (visible) selectUrl()
      else { setSelectOnReveal(true); toggle.current?.focus() }
    }
  }
  const { label, body, note } = urlCopy[kind]
  return <section className="key-card" aria-labelledby={id}>
    <h2 id={id}><Icon name={kind === "answer" ? "Link" : "KeyRound"} />{label} {draft && <small>{copy.draft}</small>}</h2>
    {!compact && <p>{body}</p>}
    <code ref={text} tabIndex={-1} translate="no" aria-label={visible ? label : maskedUrlLabel(label)}>
      {visible ? buildUrl() : "••••••••••••"}
    </code>
    <div className="actions">
      <button type="button" onClick={() => void copyUrl()} aria-label={`${label} ${copy.copy}`}><Icon name={status === copy.copied ? "Check" : "Copy"} />{copy.copy}</button>
      <button type="button" ref={toggle} aria-pressed={visible} onClick={() => setVisible(!visible)}>
        <Icon name={visible ? "EyeOff" : "Eye"} />{visible ? copy.hide : copy.reveal}
      </button>
    </div>
    <p role="status">{status}</p>
    {!compact && <p>{note}</p>}
  </section>
}

export function FocusHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  return <h1 id="page-title" ref={heading} tabIndex={-1}>{children}</h1>
}

export function ErrorState({ error, code, children }: { error: ErrorId; code?: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [title, body] = errors[error]
  useEffect(() => { heading.current?.focus() }, [error])
  const name = error === "A1" || error === "M1" ? "Link2Off"
    : error === "A3" || error === "A4" || error === "M3" || error === "A8" ? "ShieldAlert"
      : error === "A6" || error === "M4" ? "Info" : "CircleX"
  return <section>
    <h1 id="page-title" tabIndex={-1} ref={heading}><Icon name={name} size={20} />{title}</h1>
    <p>{body}</p>
    {code && <details><summary>{copy.detail}</summary><code>{code} · {new Date().toISOString()}</code></details>}
    {children}
  </section>
}

export function CryptoProgress({ message }: { message: string }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => setSlow(true), 10000)
    return () => window.clearTimeout(timeout)
  }, [])
  return <p role="status" aria-live="polite">{message}{slow && <> {copy.slow}</>}</p>
}
