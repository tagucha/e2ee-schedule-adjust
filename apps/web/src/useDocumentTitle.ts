import { useEffect } from "react"
import { appTitle, documentTitles } from "./copy"

export function useDocumentTitle(route?: string) {
  const title = route && Object.hasOwn(documentTitles, route) ? documentTitles[route as keyof typeof documentTitles] : appTitle
  useEffect(() => {
    document.title = title
  }, [title])
}
