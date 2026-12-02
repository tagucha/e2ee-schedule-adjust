import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, userEvent, within } from "storybook/test"
import { copy, maskedUrlLabel, securityLabel, urlCopy } from "../copy"
import { assertNoOverflow } from "../storybook/layout"
import { technicalHeading } from "../copy/securityDetail"
import { KeyUrlCard, SecurityBadge } from "./common"

const url = "https://example.com/" + "A".repeat(43) + "/edit#" + "A".repeat(43)
const buildUrl = () => url
const meta = { title: "Keys/URL card", component: KeyUrlCard, args: { buildUrl } } satisfies Meta<typeof KeyUrlCard>
export default meta
type Story = StoryObj<typeof meta>
type Play = NonNullable<Story["play"]>

const checkMask: Play = async ({ canvasElement, args }) => {
  const canvas = within(canvasElement)
  const label = urlCopy[args.kind].label
  const reveal = canvas.getByRole("button", { name: copy.reveal })
  await expect(canvas.getByLabelText(maskedUrlLabel(label))).toBeVisible()
  await expect(canvasElement.textContent).not.toContain(url)
  await userEvent.click(reveal)
  await expect(reveal).toHaveAttribute("aria-pressed", "true")
  await expect(canvas.getByText(url)).toBeVisible()
}

export const Management: Story = { args: { kind: "admin" }, play: checkMask }
export const ManagementCompact: Story = { args: { kind: "admin", compact: true } }
export const Shared: Story = { args: { kind: "answer" } }
export const SharedCompact: Story = { args: { kind: "answer", compact: true } }
export const Response: Story = { args: { kind: "response" }, play: checkMask }
export const ResponseCompact: Story = { args: { kind: "response", compact: true } }
export const Draft: Story = { args: { kind: "admin", draft: true } }

async function clipboard(callback: (writeText: ReturnType<typeof fn<(text: string) => Promise<void>>>) => Promise<void>, reject = false) {
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  const writeText = fn<(text: string) => Promise<void>>(() => reject ? Promise.reject(new Error("denied")) : Promise.resolve())
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })
  try { await callback(writeText) } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original)
    else Reflect.deleteProperty(navigator, "clipboard")
  }
}

export const Copied: Story = {
  args: { kind: "admin" }, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await clipboard(async writeText => {
      await userEvent.click(canvas.getByRole("button", { name: /コピー/ }))
      await expect(writeText).toHaveBeenCalledTimes(1)
      await expect(writeText).toHaveBeenCalledWith(url)
      await expect(canvas.getByRole("status")).toHaveTextContent(copy.copied)
      await expect(canvas.getByRole("button", { name: new RegExp(copy.copied + "$") })).toHaveTextContent(copy.copied)
      await expect(await canvas.findByRole("button", { name: new RegExp(copy.copy + "$") }, { timeout: 3000 })).toHaveTextContent(copy.copy)
    })
  },
}
export const CopyFailureMasked: Story = {
  args: { kind: "admin" }, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await clipboard(async () => {
      await userEvent.click(canvas.getByRole("button", { name: /コピー/ }))
      await expect(canvas.getByRole("status")).toHaveTextContent(copy.copyFailed)
      await expect(canvas.getByRole("button", { name: copy.reveal })).toHaveFocus()
      await expect(canvasElement.textContent).not.toContain(url)
    }, true)
  },
}
export const CopyFailureVisible: Story = {
  args: { kind: "answer" }, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await clipboard(async () => {
      await userEvent.click(canvas.getByRole("button", { name: /コピー/ }))
      await expect(canvas.getByRole("status")).toHaveTextContent(copy.copyVisibleFailed)
      await expect(canvas.getByText(url)).toHaveFocus()
    }, true)
  },
}

export const ProtectionDetails: Story = {
  args: { kind: "admin" },
  render: () => <><SecurityBadge verified /><button>{copy.save}</button></>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const badge = canvas.getByRole("button", { name: securityLabel(copy.verified) })
    await userEvent.click(badge)
    const dialog = canvas.getByRole("dialog", { name: copy.securityHeading })
    await expect(dialog).toBeVisible()
    await expect(within(dialog).getByRole("heading")).toHaveFocus()
    await userEvent.click(within(dialog).getByText(technicalHeading))
    await expect(dialog).toBeVisible()
    assertNoOverflow(canvasElement)
    await userEvent.click(within(dialog).getByText(technicalHeading))
    await userEvent.click(badge)
    await expect(dialog).not.toBeVisible()
    await expect(badge).toHaveAttribute("aria-expanded", "false")
    await userEvent.click(badge)
    await userEvent.keyboard("{Escape}")
    await expect(badge).toHaveFocus()
    await expect(badge).toHaveAttribute("aria-expanded", "false")
    await userEvent.click(badge)
    await userEvent.tab()
    await userEvent.tab()
    await userEvent.tab()
    await expect(canvas.getByRole("button", { name: copy.save })).toHaveFocus()
    await expect(dialog).not.toBeVisible()
  },
}
