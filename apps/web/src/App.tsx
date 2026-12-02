import { buttonStyle } from "./components/controlStyles"
import { PageLayout } from "./components/PageLayout"
import { useEffect, useState } from "react"
import { scheduleIdSchema } from "@sa/shared"
import { copy } from "./copy"
import { ErrorState } from "./components/common"
import { AnswerPage } from "./pages/AnswerPage"
import { CreatePage } from "./pages/CreatePage"
import { ManagePage } from "./pages/ManagePage"
import { SharedResultsPage } from "./pages/SharedResultsPage"
import { SharedAnswerPage } from "./pages/SharedAnswerPage"
import "./styles.css"

import { useDocumentTitle } from "./useDocumentTitle"
import { useRuntime } from "./runtime"

export function App() {
  const { navigation } = useRuntime()
  const pageLocation = () => ({ path: navigation.pathname })
  const [{ path, revision }, setLocation] = useState(() => ({ ...pageLocation(), revision: 0 }))
  useEffect(() => {
    const update = () => {
      const current = { path: navigation.pathname }
      setLocation(previous => ({ ...current, revision: previous.revision + 1 }))
    }
    window.addEventListener("hashchange", update)
    return () => window.removeEventListener("hashchange", update)
  }, [navigation])
  const match = /^\/([^/]+)\/(answer|edit|shared\/answer|shared-admin|shared)\/?$/.exec(path)
  const id = match?.[1]
  useDocumentTitle(match?.[2])
  return <PageLayout aria-labelledby="page-title">
    {id && scheduleIdSchema.safeParse(id).success
      ? match?.[2] === "answer" ? <AnswerPage key={revision} id={id} />
        : match?.[2] === "edit" ? <ManagePage key={revision} id={id} />
        : match?.[2] === "shared/answer" ? <SharedAnswerPage key={revision} id={id} />
        : <SharedResultsPage key={revision} id={id} admin={match?.[2] === "shared-admin"} />
      : path === "/" ? <CreatePage /> : <ErrorState error="A6"><a className={buttonStyle.link} href="/">{copy.newSchedule}</a></ErrorState>}
  </PageLayout>
}
