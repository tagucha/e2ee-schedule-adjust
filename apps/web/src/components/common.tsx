import { buttonStyle } from "./controlStyles"
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Check, CircleX, Copy, Eye, EyeOff, Info, KeyRound, Link, Link2Off, Lock, ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react"
import { appTitle, copy, excluded, exclusionLabels, maskedUrlLabel, securityLabel, urlCopy } from "../copy"
import { errors } from "../copy/errors"
import type { ErrorId } from "../copy/errors"
import * as security from "../copy/securityDetail"

const icons = { Check, CircleX, Copy, Eye, EyeOff, Info, KeyRound, Link, Link2Off, Lock, ShieldAlert, ShieldCheck, TriangleAlert }
const noticeTone = {
  info: "border-line bg-soft",
  warning: "border-warning-line bg-warning-bg text-warning-fg",
  error: "border-error-line bg-error-bg text-error-fg",
  success: "border-success-line bg-success-bg text-success-fg",
}
const dialogSurface = "min-w-0 border border-line bg-surface text-ink"
const tagStyle = "border border-current px-[.45rem] py-[.05rem] text-xs leading-[1.5]"

export function Icon({ name, size = 16, className }: { name: keyof typeof icons; size?: 16 | 20; className?: string }) {
  const Glyph = icons[name]
  return <Glyph className={className} size={size} strokeWidth={1.5} aria-hidden="true" />
}

const bannerIcon = { info: "Info", warning: "TriangleAlert", error: "CircleX", success: "Check" } as const

export function Banner({ kind = "info", children, takeFocus = false, announce = true }: {
  kind?: "info" | "warning" | "error" | "success"; children: ReactNode; takeFocus?: boolean; announce?: boolean;
}) {
  const banner = useRef<HTMLDivElement>(null)
  useEffect(() => { if (takeFocus) banner.current?.focus() }, [takeFocus])
  return <div className={`flex items-start gap-[.6rem] border-s-4 px-4 py-3 text-sm leading-[1.6] [&>div]:min-w-0 [&>div]:w-full [&>div]:wrap-anywhere [&_strong]:block ${noticeTone[kind]}`} ref={banner} tabIndex={takeFocus ? -1 : undefined}
    role={kind === "error" && announce ? "alert" : kind === "success" ? "status" : undefined}>
    <Icon className="mt-[.2rem]" size={20} name={bannerIcon[kind]} />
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
  return total > 0 && <Banner kind="warning"><strong>{excluded(total)}</strong><details><summary>{copy.exclusionDetail}</summary><ul role="list" className="list-disc ps-10">
    {[...entries].map(([label, count]) => <li key={label}>{label} {count}</li>)}
  </ul></details></Banner>
}

export function Modal({ title, busy = false, lightDismiss = false, onClose, actions, children }: {
  title: string; busy?: boolean; lightDismiss?: boolean; onClose: () => void;
  children: (close: () => void) => ReactNode;
  actions: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [bodyScrollable, setBodyScrollable] = useState(false)
  const id = useId()
  const dialogId = id + "-dialog"
  const close = () => {
    const dialog = document.getElementById(dialogId)
    if (dialog instanceof HTMLDialogElement) dialog.close()
  }
  useLayoutEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    const body = bodyRef.current
    const content = contentRef.current
    if (!body || !content) return
    const measure = () => setBodyScrollable(body.scrollHeight > body.clientHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(body)
    observer.observe(content)
    return () => observer.disconnect()
  }, [])
  return <dialog className={`${dialogSurface} fixed inset-0 m-auto
    w-[min(36rem,100%-2rem)] max-w-[calc(100%-2rem)] max-h-[90dvh] overflow-clip
    open:flex open:flex-col [&:modal]:overscroll-contain [&:modal]:shadow-overlay
    max-sm:inset-x-0 max-sm:bottom-0 max-sm:top-auto max-sm:m-0 max-sm:w-full max-sm:max-w-full max-sm:border-x-0 max-sm:border-b-0`}
    data-sheet="" id={dialogId} ref={ref} aria-labelledby={id} {...{ closedby: busy ? "none" : lightDismiss ? "any" : "closerequest" }}
    onClose={onClose} onCancel={event => { if (busy) event.preventDefault() }}>
    <div className="min-h-0 flex-auto overflow-y-auto overscroll-contain p-5 focus-visible:-outline-offset-4 max-sm:px-4" data-slot="dialog-body" ref={bodyRef} tabIndex={bodyScrollable ? 0 : undefined}>
      <div className="grid grid-cols-1 gap-[.85rem]" ref={contentRef}>
        <h1 className="text-h2" id={id}>{title}</h1>
        {children(close)}
      </div>
    </div>
    {actions(close)}
  </dialog>
}

export function DialogActions({ close, children, busy = false, label = copy.cancel }: {
  close: () => void; children?: ReactNode; busy?: boolean; label?: string;
}) {
  return <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-soft bg-surface px-5 py-3 max-sm:px-4 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))] max-sm:[&>button]:min-w-0 max-sm:[&>button]:flex-1" data-slot="dialog-actions">
    <button className={buttonStyle.normal} type="button" ref={button => { button?.setAttribute("autofocus", "") }} disabled={busy} onClick={close}>{label}</button>
    {children}
  </div>
}

export function Dialog({ title, busy = false, trigger, triggerLabel, triggerVariant, actions, children }: {
  title: string; busy?: boolean; trigger: string; triggerLabel?: string; triggerVariant?: "primary";
  children: ReactNode;
  actions: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={buttonStyle[triggerVariant ?? "normal"]} aria-label={triggerLabel}
      onClick={event => { event.currentTarget.focus(); setOpen(true) }}>{trigger}</button>
    {open && <Modal title={title} busy={busy} onClose={() => setOpen(false)} actions={actions}>{() => children}</Modal>}
  </>
}

export function SecurityBadge({ verified = false }: { verified?: boolean }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  const label = verified ? copy.verified : copy.encrypted

  function positionPanel() {
    if (!button.current || !panel.current) return
    const anchor = button.current.getBoundingClientRect()
    const viewportHeight = document.documentElement.clientHeight
    const above = Math.max(0, anchor.top - 4)
    const below = Math.max(0, viewportHeight - anchor.bottom - 4)
    const mobile = window.matchMedia("(width < 641px)").matches
    const placeAbove = mobile ? below < Math.min(above, viewportHeight * .65) : above > below
    const style = panel.current.style
    style.setProperty("--anchor-end", `${anchor.right}px`)
    style.setProperty("--panel-room", `${placeAbove ? above : below}px`)
    style.setProperty("--panel-top", mobile || placeAbove ? "auto" : `${viewportHeight - below}px`)
    style.setProperty("--panel-bottom", placeAbove ? `${viewportHeight - above}px` : mobile ? "0px" : "auto")
  }

  useEffect(() => {
    if (!open) return
    positionPanel()
    window.addEventListener("resize", positionPanel)
    window.addEventListener("scroll", positionPanel, true)
    return () => {
      window.removeEventListener("resize", positionPanel)
      window.removeEventListener("scroll", positionPanel, true)
    }
  }, [open])

  function close(returnFocus: boolean) {
    if (open) panel.current?.hidePopover()
    setOpen(false)
    if (returnFocus) button.current?.focus()
  }

  return <div className="flex min-h-11 max-w-full items-center" data-slot="security" onKeyDown={event => {
    if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true) }
  }}>
    <button className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center p-1" ref={button} type="button" popoverTarget={id} aria-expanded={open} aria-controls={id}
      aria-label={securityLabel(label)} onClick={event => { event.preventDefault(); void (async () => {
        const element = panel.current
        if (!element || !button.current) return
        if (open) { close(false); return }
        if (!Object.hasOwn(HTMLElement.prototype, "popover")) await import("@oddbird/popover-polyfill")
        if (!element.isConnected) return
        positionPanel()
        element.showPopover()
        setOpen(true)
        heading.current?.focus()
      })() }}>
      <span className="inline-flex h-7 items-center justify-center gap-[.35rem] border border-verified-line bg-verified-bg px-2 text-label leading-none text-verified-fg max-sm:px-[.35rem]" data-slot="security-frame">
        <Icon name={verified ? "ShieldCheck" : "Lock"} />
        <span className="leading-[1.4] max-sm:hidden" data-slot="security-label">{label}</span>
      </span>
    </button>
    <dialog ref={panel} id={id} className={`${dialogSurface}
      fixed m-0 [--panel-width:min(22rem,100%-24px)]
      top-[var(--panel-top,12px)] bottom-[var(--panel-bottom,auto)] right-auto
      left-[clamp(12px,var(--anchor-end,100%)-var(--panel-width),100%-var(--panel-width)-12px)]
      w-(--panel-width) max-w-none max-h-[min(50dvh,var(--panel-room,50dvh))]
      gap-[.6rem] overflow-y-auto p-4 text-sm leading-[1.6] shadow-overlay [&:popover-open]:grid
      max-sm:inset-x-0 max-sm:w-full max-sm:top-[var(--panel-top,auto)] max-sm:bottom-[var(--panel-bottom,0px)]
      max-sm:max-h-[min(65dvh,var(--panel-room,65dvh))] max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]`}
      data-slot="security-panel" popover="auto"
      aria-labelledby={id + "-heading"} onToggle={event => {
        if (event.target === event.currentTarget) setOpen(event.newState === "open")
      }}
      onBlur={event => {
        if (event.relatedTarget && event.relatedTarget !== button.current && !event.currentTarget.contains(event.relatedTarget)) close(false)
      }}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={id + "-heading"} ref={heading} tabIndex={-1}>{copy.securityHeading}</h2>
        <button className={buttonStyle.normal + " px-[.8rem]! py-[.3rem]! text-label"} type="button" onClick={() => close(true)}>{copy.close}</button>
      </div>
      <ul role="list" className="grid gap-[.4rem] [&>li]:grid [&>li]:grid-cols-[auto_minmax(0,1fr)] [&>li]:gap-[.4rem]">
        <li><Icon className="mt-1" name="Check" /><span>{security.protection}</span></li>
        <li><Icon className="mt-1" name="Check" /><span>{security.responseAccess}</span></li>
        {verified && <li><Icon className="mt-1" name="Check" /><span>{security.verification}</span></li>}
        <li><Icon className="mt-1" name="Check" /><span>{security.keyExchange}</span></li>
      </ul>
      <details><summary>{security.technicalHeading}</summary><dl className="mt-2 text-label leading-[1.4] text-muted [&>div]:grid [&>div]:grid-cols-[fit-content(50%)_minmax(0,1fr)] [&>div]:gap-2">
        {security.technicalEntries.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl></details>
    </dialog>
  </div>
}

export function KeyUrlCard({ kind, buildUrl, compact = false, draft = false, showDetails = true, heading: Heading = "h2" }: {
  kind: keyof typeof urlCopy; buildUrl: () => string; compact?: boolean; draft?: boolean; showDetails?: boolean; heading?: "h2" | "h3";
}) {
  const [visible, setVisible] = useState(kind === "answer" && !compact)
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
  const hideTimer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!selectOnReveal) return
    if (visible) selectUrl()
    else toggle.current?.focus()
  }, [visible, selectOnReveal])
  useEffect(() => {
    if (!visible || (kind === "answer" && !compact)) return
    const hide = () => {
      if (document.hidden) {
        setVisible(false)
        setSelectOnReveal(false)
        setStatus("")
      }
    }
    document.addEventListener("visibilitychange", hide)
    return () => {
      document.removeEventListener("visibilitychange", hide)
      window.clearTimeout(hideTimer.current)
    }
  }, [compact, kind, visible])
  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(buildUrl())
      setStatus(copy.copied)
    } catch {
      setStatus(visible ? copy.copyVisibleFailed : copy.copyFailed)
      if (visible) selectUrl()
      else setSelectOnReveal(true)
    }
  }
  useEffect(() => {
    if (status !== copy.copied) return
    const reset = window.setTimeout(() => setStatus(""), 2000)
    return () => window.clearTimeout(reset)
  }, [status])
  const { label, body, note } = urlCopy[kind]
  const expanded = !compact || visible || selectOnReveal
  const url = expanded ? buildUrl() : ""
  const fragment = url.indexOf("#")
  const copyButton = <button className={buttonStyle.normal} type="button" onClick={() => void copyUrl()} aria-label={`${label} ${status === copy.copied ? copy.copied : copy.copy}`}>
    <Icon name={status === copy.copied ? "Check" : "Copy"} />{status === copy.copied ? copy.copied : copy.copy}
  </button>
  return <section data-slot="key-card" data-compact={compact ? "" : undefined}
    className={`grid min-w-0 border border-line bg-surface ${compact ? "gap-1 px-3 py-2" : "gap-[.6rem] px-[1.1rem] py-4"}`} aria-labelledby={id}
    onFocus={() => window.clearTimeout(hideTimer.current)}
    onBlur={event => {
      if (!visible || (kind === "answer" && !compact) || event.currentTarget.contains(event.relatedTarget)) return
      hideTimer.current = window.setTimeout(() => {
        setVisible(false)
        setSelectOnReveal(false)
        setStatus("")
      }, 60000)
    }}>
    <div className="flex flex-wrap items-center gap-2">
      <Icon name={kind === "answer" ? "Link" : "KeyRound"} />
      <Heading className="text-[.95rem] tracking-[.04em]" id={id}>{label}</Heading>
      <div className="ms-auto flex min-w-0 flex-wrap gap-[.35rem]">
        {draft && <span className={`${tagStyle} bg-warning-bg text-warning-fg`}>{copy.draft}</span>}
        <span className={`${tagStyle} ${kind === "answer" ? "text-muted" : ""}`}>{kind === "answer" ? copy.shareTag : copy.privateTag}</span>
      </div>
      {compact && !expanded && copyButton}
    </div>
    {!compact && kind === "admin" && <p className="text-sm text-muted">{body}</p>}
    {expanded && <div className={`grid min-w-0 border border-line bg-paper max-md:grid-cols-2 [&>button]:border-y-0 [&>button]:border-e-0 max-md:[&>button:first-of-type]:border-s-0 ${kind === "answer" && !compact ? "grid-cols-[minmax(0,1fr)_auto] max-md:[&>button]:col-span-full" : "grid-cols-[minmax(0,1fr)_auto_auto]"}`}>
      <code className="font-base px-3 py-[.7rem] text-sm select-all max-md:col-span-full max-md:border-b max-md:border-line" ref={text} tabIndex={-1} translate="no" aria-label={visible ? label : maskedUrlLabel(label)}>
        {visible ? url : `${fragment < 0 ? "" : url.slice(0, fragment)}#••••••••••••`}
      </code>
      {(kind !== "answer" || compact) && <button className={buttonStyle.normal} type="button" ref={toggle} aria-pressed={visible} onClick={() => {
        setVisible(!visible)
        setSelectOnReveal(compact || (!visible && status === copy.copyFailed))
        if (!visible && status === copy.copyFailed) setStatus(copy.copyVisibleFailed)
        if (visible) setStatus(compact ? copy.copyFailed : "")
      }}>
        <Icon name={visible ? "EyeOff" : "Eye"} />{visible ? copy.hide : copy.reveal}
      </button>}
      {copyButton}
    </div>}
    <p className="empty:hidden text-label leading-[1.4] text-muted" role="status">{status}</p>
    {compact && showDetails && <details className="text-sm text-muted"><summary>{copy.more}</summary><p>{body}</p><p>{note}</p></details>}
    {!compact && <>
      {draft && <p className="text-label leading-[1.4] text-muted">{copy.draftNote}</p>}
      <p className={`flex items-start gap-2 text-sm leading-[1.6] ${kind === "answer" ? "text-muted" : "border-s-4 border-warning-line bg-warning-bg px-3 py-2 text-warning-fg"}`}><Icon className="mt-[.2rem]" name={kind === "answer" ? "Info" : "TriangleAlert"} /><span>{note}</span></p>
    </>}
  </section>
}

export function PageHeader({ title, verified = false, subtitle }: {
  title: string; verified?: boolean; subtitle?: string;
}) {
  return <header className="flex flex-wrap items-baseline justify-between gap-4 border-b-3 border-double border-line pb-[.7rem] max-md:gap-y-1 max-sm:items-center max-sm:gap-2"><div>
    <h1 id="page-title">{title}</h1>
    {subtitle && <p className="text-label leading-[1.4] text-muted">{subtitle}</p>}
  </div><div className="flex flex-wrap items-center gap-4 max-sm:gap-1"><span className="text-label leading-[1.4] text-muted">{copy.timezone}</span><SecurityBadge verified={verified} /></div></header>
}

export function Toast({ children }: { children: ReactNode }) {
  return <p className="inline-flex items-center gap-2 border border-success-line bg-success-bg px-4 py-3 text-sm text-success-fg shadow-overlay" role="status"><Icon name="Check" />{children}</p>
}

export function CompletionHeading({ children, takeFocus }: { children: ReactNode; takeFocus: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (takeFocus) heading.current?.focus() }, [takeFocus])
  return <h2 className="text-[1.35rem]" ref={heading} tabIndex={takeFocus ? -1 : undefined}>{children}</h2>
}

export function ErrorState({ error, code, children, takeFocus = false }: { error: ErrorId; code?: string; children?: ReactNode; takeFocus?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const [title, body] = errors[error]
  useEffect(() => { if (takeFocus) heading.current?.focus() }, [error, takeFocus])
  const name = error === "A1" || error === "M1" ? "Link2Off"
    : error === "A3" || error === "A4" || error === "M3" || error === "A8" ? "ShieldAlert"
      : error === "A6" || error === "M4" ? "Info" : "CircleX"
  const tone = name === "Info" ? "info" : error === "A1" || error === "M1" ? "warning" : "error"
  const border = { info: "border-line", warning: "border-warning-line", error: "border-error-line" }[tone]
  const foreground = { info: "text-ink", warning: "text-warning-fg", error: "text-error-fg" }[tone]
  return <>
    <SimpleHeader />
    <section className={`grid max-w-[52rem] justify-items-start gap-3 border-s-4 ps-4 py-1 text-sm leading-[1.6] text-ink [&>*]:min-w-0 [&>*]:max-w-full [&>form]:w-full ${border}`}>
      <h2 className={`flex items-start gap-2 ${foreground}`} tabIndex={takeFocus ? -1 : undefined} ref={heading}><Icon className="mt-[.2rem]" name={name} size={20} />{title}</h2>
      <p>{body}</p>
      {code && <details><summary>{copy.detail}</summary><code>{code} · {new Date().toISOString()}</code></details>}
      {children}
    </section>
  </>
}

function SimpleHeader() {
  return <header className="border-b-3 border-double border-line pb-2"><h1 id="page-title">{appTitle}</h1></header>
}

export function CryptoProgress({ message, fullPage = false }: { message: string; fullPage?: boolean }) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => setSlow(true), 10000)
    return () => window.clearTimeout(timeout)
  }, [])
  return <>
    {fullPage && <SimpleHeader />}
    <div className={`flex flex-col gap-1 text-sm ${fullPage ? "max-w-[28rem]" : "flex-col-reverse!"}`} role="status" aria-live="polite">
      <p>{message}{slow && <> {copy.slow}</>}</p>
      <div className="h-0.5 overflow-clip bg-soft before:block before:h-full before:w-2/5 before:animate-progress before:bg-ink" aria-hidden="true" />
    </div>
  </>
}
