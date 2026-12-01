import { createContext, useContext } from "react"
import { api } from "./api/client"
import { vault } from "./keys/vault"

export type Navigation = {
  readonly origin: string
  readonly pathname: string
  readonly search: string
  readonly hash: string
  assign(url: string): void
  replace(url: string): void
  reload(): void
}

const browser: Navigation = {
  get origin() { return location.origin },
  get pathname() { return location.pathname },
  get search() { return location.search },
  get hash() { return location.hash },
  assign: url => location.assign(url),
  replace: url => history.replaceState(history.state, "", url),
  reload: () => location.reload(),
}

export const RuntimeContext = createContext({ api, vault, navigation: browser })
export const useRuntime = () => useContext(RuntimeContext)

export const dropFragment = (navigation: Navigation) => navigation.replace(navigation.pathname + navigation.search)
