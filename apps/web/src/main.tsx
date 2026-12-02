import { Component } from "react"
import type { PropsWithChildren } from "react"
import { Banner } from "./components/common"
import { buttonStyle } from "./components/controlStyles"
import { PageLayout } from "./components/PageLayout"
import { copy } from "./copy"
import { createRoot } from "react-dom/client"
import { App } from "./App"

class ErrorBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (!this.state.failed) return this.props.children
    return <PageLayout><Banner kind="error">
      <p>{copy.unexpected}</p>
      <button className={buttonStyle.normal} type="button" onClick={() => location.reload()}>{copy.reload}</button>
    </Banner></PageLayout>
  }
}

const root = document.querySelector("#root")
if (!root) throw new Error("Missing application root")
createRoot(root, { onCaughtError: () => {} }).render(<ErrorBoundary><App /></ErrorBoundary>)
