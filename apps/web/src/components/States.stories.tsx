import { useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, userEvent, within } from "storybook/test"
import { copy, restoreErrors } from "../copy"
import { assertNoOverflow, assertNoOverlap } from "../storybook/layout"
import { errors } from "../copy/errors"
import { Banner, CryptoProgress, ErrorState, ExcludedResponsesBanner } from "./common"
import { NameField } from "./NameField"
import { KeyRestoreForm } from "./KeyRestoreForm"
import { TurnstileField } from "./TurnstileField"

const meta = { title: "Status/Error state", component: ErrorState } satisfies Meta<typeof ErrorState>
export default meta
type Story = StoryObj<typeof meta>

export const MissingAnswer: Story = { args: { error: "A1" } }
export const BadAnswerKey: Story = { args: { error: "A2", children: <button>{copy.oldKey}</button> } }
export const KeyMismatch: Story = {
  args: { error: "A3", code: "SCHEDULE_KEY_MISMATCH_" + "A".repeat(180) }, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole("heading", { name: errors.A3[0] })).not.toHaveFocus()
    await userEvent.click(canvas.getByText(copy.detail))
    await expect(canvas.getByText(/SCHEDULE_KEY_MISMATCH/)).toBeVisible()
  },
}
export const SignatureMismatch: Story = { args: { error: "A4", code: "SCHEDULE_SIGNATURE_INVALID" } }
export const OwnAnswerNetwork: Story = { args: { error: "A5a" } }
export const OwnAnswerMismatch: Story = { args: { error: "A5b" } }
export const AnswerMissing: Story = { args: { error: "A6" } }
export const AnswerNetwork: Story = { args: { error: "A7" } }
export const AnswerUpdateMismatch: Story = { args: { error: "A8" } }
export const MissingManagementKey: Story = { args: { error: "M1" } }
export const BadManagementKey: Story = { args: { error: "M2" } }
export const ManagementMismatch: Story = { args: { error: "M3", code: "SCHEDULE_KEY_MISMATCH" } }
export const ManagementMissing: Story = { args: { error: "M4" } }
export const ManagementNetwork: Story = { args: { error: "M5" } }

export const Exclusions: Story = {
  args: { error: "A1" },
  render: () => <ExcludedResponsesBanner counts={{ identity: 0, signature: 1, decrypt: 2, schema: 1 }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText("確認できなかった回答が 4 件あります")).toBeVisible()
    await expect(canvas.queryByText("回答者の確認 0")).not.toBeInTheDocument()
    await expect(canvas.queryByRole("alert")).not.toBeInTheDocument()
  },
}
export const LayoutOverflowDetection: Story = {
  args: { error: "A1" },
  render: () => <div style={{ width: 100 }}>
    <div data-testid="scroll-region" style={{ overflowX: "auto" }}>
      <div style={{ width: 160 }}>Scrollable content</div>
    </div>
  </div>,
  play: async ({ canvasElement }) => {
    const region = within(canvasElement).getByTestId("scroll-region")
    await expect(() => assertNoOverflow(canvasElement)).not.toThrow()
    try {
      region.style.width = "160px"
      // This element fits the viewport but exceeds its immediate parent.
      await expect(() => assertNoOverflow(canvasElement)).toThrow(/exceeds parent/)
      region.style.width = ""
      region.style.overflowX = "visible"
      await expect(() => assertNoOverflow(canvasElement)).toThrow(/exceeds its 100px box/)
    } finally {
      region.style.width = ""
      region.style.overflowX = "auto"
    }
  },
}
export const LayoutCellAndOverlapDetection: Story = {
  args: { error: "A1" },
  render: () => <div style={{ width: 100, overflowX: "auto" }}>
    <style>{'.layout-pseudo[data-active]::after { content: ""; position: absolute; inset: 0 -4px 0 auto; width: 4px; }'}</style>
    <table style={{ width: 160, tableLayout: "fixed" }}><tbody><tr>
      <td><button type="button" data-testid="cell-button">Cell</button></td><td>Next</td>
    </tr></tbody></table>
    <div style={{ display: "flex" }}>
      <span className="layout-pseudo" data-testid="pseudo" style={{ position: "relative" }}>First</span>
      <span data-testid="sibling">Second</span>
    </div>
  </div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = canvas.getByTestId("cell-button")
    const sibling = canvas.getByTestId("sibling")
    const pseudo = canvas.getByTestId("pseudo")
    try {
      button.style.minWidth = "100px"
      await expect(() => assertNoOverflow(canvasElement)).toThrow(/button exceeds parent/)
      button.style.minWidth = ""
      button.style.height = "1px"
      button.style.minHeight = "0"
      button.style.overflow = "clip"
      await expect(() => assertNoOverflow(canvasElement)).toThrow(/height|text exceeds parent/)
      button.removeAttribute("style")
      sibling.style.marginInlineStart = "-1px"
      await expect(() => assertNoOverlap(canvasElement)).toThrow(/Layout overlap/)
      sibling.style.marginInlineStart = ""
      pseudo.dataset.active = ""
      await expect(() => assertNoOverlap(canvasElement)).toThrow(/::after/)
    } finally {
      button.removeAttribute("style")
      sibling.style.marginInlineStart = ""
      delete pseudo.dataset.active
    }
  },
}
export const LayoutSafariFormGuard: Story = {
  args: { error: "A1" },
  render: () => <label>{copy.start}<input type="time" /></label>,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByLabelText(copy.start)
    await expect(() => assertNoOverflow(canvasElement)).not.toThrow()
    try {
      field.style.appearance = "auto"
      await expect(() => assertNoOverflow(canvasElement)).toThrow(/input lacks intrinsic-width guards/)
    } finally {
      field.style.appearance = ""
    }
  },
}
export const Progress: Story = { args: { error: "A1" }, render: () => <CryptoProgress message={copy.sealing} /> }
export const Feedback: Story = {
  args: { error: "A1" }, render: () => <><Banner kind="success">{copy.saved}</Banner><Banner kind="error">{copy.network}</Banner><Banner>{copy.noAnswers}</Banner></>,
  play: async ({ canvasElement }) => { await expect(within(canvasElement).getByRole("alert")).toHaveTextContent(copy.network) },
}
export const Restore: Story = {
  args: { error: "M1" }, render: () => <KeyRestoreForm id={"A".repeat(43)} open={() => Promise.resolve(undefined)} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const field = canvas.getByRole("textbox", { name: copy.url })
    await userEvent.type(field, "https://example.com/")
    await userEvent.click(canvas.getByRole("button", { name: copy.restore }))
    await expect(field).toHaveAccessibleDescription(restoreErrors.origin)
  },
}

function TurnstileExample() {
  const [token, setToken] = useState("")
  return <><TurnstileField flow="W2" reset={0} onToken={setToken} /><button disabled={!token}>{copy.answerSubmit}</button></>
}
const verifyReset = fn()
export const Verification: Story = {
  args: { error: "A1" },
  beforeEach: () => {
    const previous = window.turnstile
    window.turnstile = {
      render(container, options) {
        const verify = document.createElement("button")
        verify.textContent = "Verify"
        verify.onclick = () => options.callback("mock")
        const expire = document.createElement("button")
        expire.textContent = "Expire"
        expire.onclick = () => options["expired-callback"]()
        container.append(verify, expire)
        return "mock"
      },
      reset: verifyReset,
      remove: fn(),
    }
    return () => { window.turnstile = previous }
  },
  render: () => <TurnstileExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const send = canvas.getByRole("button", { name: copy.answerSubmit })
    await expect(send).toBeDisabled()
    await userEvent.click(await canvas.findByRole("button", { name: "Verify" }))
    await expect(send).toBeEnabled()
    await userEvent.click(canvas.getByRole("button", { name: "Expire" }))
    await expect(send).toBeDisabled()
    await userEvent.click(canvas.getByRole("button", { name: copy.verifyAgain }))
    await expect(verifyReset).toHaveBeenCalled()
  },
}

export const NameEmpty: Story = { args: { error: "A1" }, render: () => <NameField value="" /> }
export const NameTen: Story = { args: { error: "A1" }, render: () => <NameField value="123456789😀" /> }
export const NameTooLong: Story = {
  args: { error: "A1" }, render: () => <NameField value="12345678👩‍💻" />,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole("textbox", { name: copy.name })
    await expect(field).toHaveAttribute("aria-invalid", "true")
    await expect(field).toHaveAccessibleDescription(/11\/10/)
    await expect(field).not.toHaveAttribute("maxlength")
  },
}
