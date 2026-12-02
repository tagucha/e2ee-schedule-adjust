import { useLayoutEffect, useState } from "react"
import type { ReactNode } from "react"
import { Vault } from "../keys/vault"
import { RuntimeContext } from "../runtime"
import type { Navigation } from "../runtime"
import { createMockApi } from "./mockApi"

export const verifyLabel = "Verify (mock)"

export function installTurnstile() {
  const original = window.turnstile
  const buttons = new Map<string, HTMLButtonElement>()
  let sequence = 0
  window.turnstile = {
    render(host, options) {
      const id = String(++sequence)
      const button = document.createElement("button")
      button.type = "button"
      button.textContent = verifyLabel
      button.dataset.size = options.size
      button.dataset.theme = options.theme
      button.onclick = () => { button.disabled = true; options.callback("mock") }
      buttons.set(id, button)
      host.append(button)
      return id
    },
    reset(id) {
      const button = buttons.get(id)
      if (button) button.disabled = false
    },
    remove(id) { buttons.get(id)?.remove(); buttons.delete(id) },
  }
  return () => { window.turnstile = original }
}

export function createScenario(path = "/") {
  const mock = createMockApi()
  const origin = "https://schedule.example"
  let url = new URL(path, origin)
  const storage = new Map<string, string>()
  const subscribers = new Set<() => void>()
  const scenario = {
    ...mock,
    storage,
    rejectWrite: (() => false) as (key: string) => boolean,
    rejectRead: (() => false) as (key: string) => boolean,
    newVault() {
      return new Vault({
        getItem: key => {
          if (scenario.rejectRead(key)) throw new Error("Mock storage unavailable")
          return storage.get(key) ?? null
        },
        setItem: (key, value) => {
          if (scenario.rejectWrite(key)) throw new Error("Mock storage unavailable")
          storage.set(key, value)
        },
        removeItem: key => { storage.delete(key) },
      })
    },
    subscribe(listener: () => void) {
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    },
    navigation: {
      origin,
      get pathname() { return url.pathname },
      get search() { return url.search },
      get hash() { return url.hash },
      assign(next: string) {
        url = new URL(next, origin)
        for (const listener of subscribers) listener()
      },
      replace(next: string) { url = new URL(next, origin) },
      reload() { this.assign(url.href) },
    } satisfies Navigation,
  }
  return scenario
}

export type Scenario = ReturnType<typeof createScenario>
export function StoryRuntime({ scenario, children }: { scenario: Scenario; children: (path: string) => ReactNode }) {
  const [view, setView] = useState(() => ({ revision: 0, vault: scenario.newVault() }))
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    const restore = installTurnstile()
    const unsubscribe = scenario.subscribe(() => setView(previous => ({ revision: previous.revision + 1, vault: scenario.newVault() })))
    let active = true
    queueMicrotask(() => { if (active) setReady(true) })
    return () => { active = false; unsubscribe(); restore() }
  }, [scenario])
  return ready && <RuntimeContext.Provider key={view.revision} value={{ api: scenario.api, vault: view.vault, navigation: scenario.navigation }}>
    <div onClick={event => {
      const link = event.target instanceof Element && event.target.closest("a")
      if (link && link.getAttribute("href") === "/") { event.preventDefault(); scenario.navigation.assign("/") }
    }}>{children(scenario.navigation.pathname)}</div>
  </RuntimeContext.Provider>
}
