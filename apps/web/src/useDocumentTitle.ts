import { useEffect } from "react"
import { appTitle, documentTitles } from "./copy"

export function useDocumentTitle(route?: string) {
  const title = route === "answer" || route === "edit" ? documentTitles[route] : appTitle
  useEffect(() => {
    document.title = title
  }, [title])
}
