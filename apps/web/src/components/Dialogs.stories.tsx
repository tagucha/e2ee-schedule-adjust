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
    await expect(dialog).toHaveAttribute("open")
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
    await userEvent.click(trigger)
    const dialog = within(canvas.getByRole("dialog"))
    await expect(dialog.getByRole("button", { name: copy.cancel })).toHaveFocus()
    await expect(dialog.getByRole("button", { name: copy.remove })).toBeDisabled()
    const host = dialog.getByRole("group", { name: copy.verification })
    const compact = host.clientWidth < 300
    await expect(host).toHaveAttribute("data-size", compact ? "compact" : "flexible")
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
  },
}
export const SaveGate: Story = { render: () => <SaveConfirmation done={fn()} confirmed={false}><p>{copy.url}</p></SaveConfirmation> }
export const UnverifiedBadge: Story = { render: () => <SecurityBadge /> }
export const BadgeNearViewportBottom: Story = {
  render: () => <div style={{ paddingBlockStart: "75dvh" }}><SecurityBadge verified /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const badge = canvas.getByRole("button", { name: securityLabel(copy.verified) })
    await userEvent.click(badge)
    const panel = canvas.getByRole("dialog", { name: copy.securityHeading })
    await expect(panel).toBeVisible()
    await expect(panel.getBoundingClientRect().bottom).toBeLessThan(badge.getBoundingClientRect().top)
    assertNoOverlap(canvasElement)
  },
}
export const Slow: Story = {
  beforeEach: () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "setTimeout")!
    const setTimeout = window.setTimeout.bind(window)
    Object.defineProperty(window, "setTimeout", {
      ...descriptor,
      value: (handler: TimerHandler, delay?: number, ...args: unknown[]) => setTimeout(handler, delay === 10000 ? 0 : delay, ...args),
    })
    return () => { Object.defineProperty(window, "setTimeout", descriptor) }
  },
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(new RegExp(copy.slow))).toBeVisible()
  },
}
