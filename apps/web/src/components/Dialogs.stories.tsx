import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, userEvent, within } from "storybook/test"
import { copy, securityLabel } from "../copy"
import { slots } from "../schedule/grid"
import { definition } from "../storybook/fixtures"
import { assertNoOverflow, assertNoOverlap } from "../storybook/layout"
import { installTurnstile } from "../storybook/runtime"
import { DeleteScheduleDialog } from "./DeleteScheduleDialog"
import { Recovery, SaveConfirmation } from "./Recovery"
import { BulkAnswerDialog, ResultDetailDialog } from "./ResponseGrid"
import { CryptoProgress, Dialog, DialogActions, SecurityBadge } from "./common"

const meta = { title: "Status/Dialogs", component: CryptoProgress, args: { message: copy.loading } } satisfies Meta<typeof CryptoProgress>
export default meta
type Story = StoryObj<typeof meta>

export const Bulk: Story = {
  render: () => <BulkAnswerDialog label={definition.title} apply={fn()} onClose={fn()} />,
  play: async ({ canvasElement }) => {
    const dialog = within(canvasElement).getByRole("dialog")
    await expect(dialog).toBeVisible()
    const style = getComputedStyle(dialog)
    await expect(style.overscrollBehavior).toBe("contain")
    await expect(style.boxShadow).not.toBe("none")
    await expect(dialog.querySelector("[data-slot=dialog-body]")).not.toHaveAttribute("tabindex")
    assertNoOverflow(canvasElement)
  },
}
export const Detail: Story = { render: () => <ResultDetailDialog slot={slots(definition)[0]} responses={[{ name: "Guest", answers: ["maybe", null] }]} onClose={fn()} /> }
export const Delete: Story = {
  beforeEach: () => installTurnstile(),
  render: () => <DeleteScheduleDialog active={false} deleting={false} error="" token="" reset={0} onToken={fn()} onDelete={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = canvas.getByRole("button", { name: copy.remove })
    await expect(getComputedStyle(trigger).backgroundColor).toBe("rgb(23, 23, 19)")
    await userEvent.click(trigger)
    const dialog = within(canvas.getByRole("dialog"))
    await expect(dialog.getByRole("button", { name: copy.cancel })).toHaveFocus()
    await expect(dialog.getByRole("button", { name: copy.remove })).toBeDisabled()
    const host = dialog.getByRole("group", { name: copy.verification })
    const compact = host.clientWidth < 300
    await expect(host).toHaveAttribute("data-size", compact ? "compact" : "flexible")
    await expect(getComputedStyle(host).minHeight).toBe(compact ? "140px" : "65px")
  },
}
export const DeleteError: Story = {
  beforeEach: () => installTurnstile(),
  render: () => <DeleteScheduleDialog active={false} deleting={false} error={"DELETE_ERROR_".repeat(80)}
    token="" reset={0} onToken={fn()} onDelete={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: copy.remove }))
    const dialog = canvas.getByRole("dialog")
    const body = dialog.querySelector("[data-slot=dialog-body]") as HTMLElement
    body.scrollTop = body.scrollHeight
    await expect(within(dialog).getByRole("alert")).toBeVisible()
    await expect(body.getBoundingClientRect().bottom).toBeLessThanOrEqual(dialog.querySelector("[data-slot=dialog-actions]")!.getBoundingClientRect().top)
  },
}
export const Busy: Story = {
  render: () => <Dialog title={copy.remove} trigger={copy.remove} busy actions={close => <DialogActions close={close} busy />}><p>{copy.deleting}</p></Dialog>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: copy.remove }))
    await userEvent.keyboard("{Escape}")
    const dialog = canvas.getByRole("dialog")
    await expect(dialog).toBeVisible()
    await expect(within(dialog).getByRole("button", { name: copy.cancel })).toBeDisabled()
  },
}
export const Recover: Story = {
  render: () => <Recovery flow="W1" message={copy.pendingCreate} check={fn()} discard={fn()} busy={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: copy.discard }))
    await expect(canvas.getByRole("dialog")).toBeVisible()
  },
}
export const RecoveryErrorWithBackup: Story = {
  beforeEach: () => installTurnstile(),
  render: () => <Recovery flow="W1" message={copy.network} error retry={fn()} discard={fn()} busy={false}
    backup={{ kind: "admin", buildUrl: () => "https://example.test/edit#draft" }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const alert = canvas.getByRole("alert")
    await expect(alert).toHaveTextContent(copy.network)
    await expect(alert).not.toContainElement(canvas.getByRole("checkbox"))
    const card = canvas.getByRole("region", { name: /管理/ })
    await expect(alert).not.toContainElement(card)
    await expect(within(card).getByText(copy.draft)).toBeVisible()
    await expect(within(card).getByText(copy.privateTag)).toBeVisible()
  },
}
export const SaveGate: Story = { render: () => <SaveConfirmation done={fn()} confirmed={false}><p>{copy.url}</p></SaveConfirmation> }
export const UnverifiedBadge: Story = { render: () => <SecurityBadge /> }
export const BadgeNearViewportBottom: Story = {
  render: () => <div style={{ paddingBlockStart: "75dvh" }}><SecurityBadge verified /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const badge = canvas.getByRole("button", { name: securityLabel(copy.verified) })
    const badgeBox = badge.getBoundingClientRect()
    await expect(badgeBox.width).toBeGreaterThanOrEqual(44)
    await expect(badgeBox.height).toBeGreaterThanOrEqual(44)
    await expect(getComputedStyle(badge).backgroundColor).toBe("rgba(0, 0, 0, 0)")
    const frame = badge.querySelector("[data-slot=security-frame]")!
    await expect(frame.getBoundingClientRect().height).toBeLessThan(badgeBox.height)
    await expect(getComputedStyle(frame).borderTopWidth).toBe("1px")
    await expect(getComputedStyle(badge.querySelector("[data-slot=security-label]")!).display === "none")
      .toBe(window.innerWidth <= 640)
    await userEvent.click(badge)
    const panel = canvas.getByRole("dialog", { name: copy.securityHeading })
    await expect(getComputedStyle(panel).display).toBe("grid")
    await expect(panel.getBoundingClientRect().bottom).toBeLessThan(badge.getBoundingClientRect().top)
    assertNoOverlap(canvasElement)
  },
}
export const Slow: Story = {
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(new RegExp(copy.slow), {}, { timeout: 12000 })).toBeVisible()
  },
}
