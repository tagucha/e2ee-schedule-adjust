import type { Preview } from "@storybook/react-vite"
import { assertNoOverflow, assertNoOverlap } from "../src/storybook/layout"
import "../src/styles.css"

const preview: Preview = {
  parameters: { a11y: { test: "error" } },
  async beforeEach() {
    if (import.meta.env.MODE !== "test") return
    const [{ inject }, { page }] = await Promise.all([import("vitest"), import("vitest/browser")])
    const { width, height } = inject("storyViewport")
    await page.viewport(width, height)
    if (window.innerWidth !== width || window.innerHeight !== height) {
      throw new Error(`Expected a ${width}×${height} story viewport`)
    }
  },
  async afterEach({ canvasElement }) {
    if (import.meta.env.MODE !== "test") return
    await document.fonts.ready
    assertNoOverflow(canvasElement)
    assertNoOverlap(canvasElement)
  },
}
export default preview

declare module "vitest" {
  interface ProvidedContext {
    storyViewport: { width: number; height: number }
  }
}
