import { buttonStyle } from "./controlStyles"
import { useEffect, useId, useRef, useState } from "react"
import { TURNSTILE_ACTIONS } from "@sa/shared"
import { copy } from "../copy"
import { Banner } from "./common"

type Widget = {
  render(container: HTMLElement, options: {
    sitekey: string; action: string; size: "compact" | "flexible"; callback(token: string): void;
    "expired-callback"(): void; "error-callback"(): void;
  }): string
  reset(id: string): void
  remove(id: string): void
}

declare global {
  interface Window { turnstile?: Widget }
}

const siteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim()
  || (import.meta.env.PROD ? undefined : "1x00000000000000000000AA")

let script: Promise<void> | undefined
function loadTurnstile() {
  if (window.turnstile) return Promise.resolve()
  script ??= new Promise<void>((resolve, reject) => {
    const element = document.createElement("script")
    element.src = import.meta.env.VITE_TURNSTILE_SCRIPT_URL as string | undefined ?? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
    element.async = true
    element.onload = () => resolve()
    element.onerror = () => { element.remove(); script = undefined; reject(new Error("Turnstile unavailable")) }
    document.head.append(element)
  })
  return script
}

export function TurnstileField({ flow, reset, onToken, disabled = false }: {
  flow: keyof typeof TURNSTILE_ACTIONS; reset: number; disabled?: boolean; onToken: (token: string) => void;
}) {
  const id = useId()
  const host = useRef<HTMLDivElement>(null)
  const widget = useRef<string | undefined>(undefined)
  const [state, setState] = useState<"loading" | "waiting" | "ready" | "expired" | "error">("loading")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const container = host.current
    if (!container || !siteKey) return
    const configuredKey = siteKey
    let active = true
    let generation = 0
    let lastSize: "compact" | "flexible" | undefined
    function render() {
      if (!active || !container) return
      const size = container.clientWidth < 300 ? "compact" : "flexible"
      container.dataset.size = size
      container.classList.toggle("min-h-[140px]", size === "compact")
      container.classList.toggle("min-h-[65px]", size !== "compact")
      if (!window.turnstile) return
      if (lastSize === size) return
      lastSize = size
      const currentGeneration = ++generation
      const current = () => active && generation === currentGeneration
      if (widget.current !== undefined) window.turnstile.remove(widget.current)
      onToken("")
      setState("waiting")
      widget.current = window.turnstile.render(container, {
        sitekey: configuredKey,
        action: TURNSTILE_ACTIONS[flow], size,
        callback: token => { if (current()) { setState("ready"); onToken(token) } },
        "expired-callback": () => { if (current()) { setState("expired"); onToken("") } },
        "error-callback": () => { if (current()) { setState("error"); onToken("") } },
      })
    }
    let frame = 0
    const observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(render)
    })
    render()
    observer.observe(container)
    void loadTurnstile().then(() => {
      if (!active) return
      if (!window.turnstile) { script = undefined; throw new Error("Turnstile unavailable") }
      render()
    }).catch(() => { if (active) setState("error") })
    return () => {
      active = false
      observer.disconnect()
      window.cancelAnimationFrame(frame)
      if (widget.current !== undefined) window.turnstile?.remove(widget.current)
      widget.current = undefined
    }
  }, [flow, onToken, attempt])

  useEffect(() => {
    if (widget.current !== undefined) {
      let active = true
      window.turnstile?.reset(widget.current)
      queueMicrotask(() => { if (active) setState("waiting") })
      return () => { active = false }
    }
  }, [reset])

  function retry() {
    onToken("")
    if (widget.current !== undefined) {
      window.turnstile?.reset(widget.current)
      setState("waiting")
    } else { setState("loading"); setAttempt(attempt + 1) }
  }
  return <section aria-labelledby={id}>
    <h2 className="text-sm" id={id}>{copy.verification}</h2>
    <div className="min-h-[65px] w-full max-w-full [&_div]:min-w-0 [&_div]:max-w-full [&_iframe]:block [&_iframe]:max-w-full" inert={disabled} ref={host} role="group" aria-labelledby={id} />
    {!siteKey && <Banner kind="error">{copy.verificationUnavailable}</Banner>}
    {siteKey && state === "loading" && <p role="status">{copy.verificationLoading}</p>}
    {state === "waiting" && <p>{copy.verificationWaiting}</p>}
    {(state === "error" || state === "expired") && <>
      <Banner kind={state === "error" ? "error" : "warning"}>{state === "error" ? copy.verificationFailed : copy.verificationExpired}</Banner>
      <button className={buttonStyle.normal} type="button" onClick={retry}>{copy.verifyAgain}</button>
    </>}
  </section>
}
