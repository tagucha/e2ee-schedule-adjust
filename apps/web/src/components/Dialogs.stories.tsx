import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fn, userEvent, within } from "storybook/test"
import { copy } from "../copy"
import { slots } from "../schedule/grid"
import { definition } from "../storybook/fixtures"
import { assertNoOverflow } from "../storybook/layout"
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
    await expect(within(canvasElement).getByRole("dialog")).toBeVisible()
    assertNoOverflow(canvasElement)
  },
}
export const Detail: Story = { render: () => <ResultDetailDialog slot={slots(definition)[0]} responses={[{ name: "Guest", answers: ["maybe", null] }]} onClose={fn()} /> }
export const Delete: Story = {
  beforeEach: () => installTurnstile(),
  render: () => <DeleteScheduleDialog active={false} deleting={false} error="" token="" reset={0} onToken={fn()} onDelete={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: copy.remove }))
    const dialog = within(canvas.getByRole("dialog"))
    await expect(dialog.getByRole("button", { name: copy.cancel })).toHaveFocus()
    await expect(dialog.getByRole("button", { name: copy.remove })).toBeDisabled()
    const host = dialog.getByRole("group", { name: copy.verification })
    const compact = host.clientWidth < 300
    await expect(host).toHaveAttribute("data-size", compact ? "compact" : "flexible")
    await expect(getComputedStyle(host).minHeight).toBe(compact ? "140px" : "65px")
  },
}
export const Busy: Story = {
  render: () => <Dialog title={copy.remove} trigger={copy.remove} busy>{close => <><p>{copy.deleting}</p><DialogActions close={close} busy /></>}</Dialog>,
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
  render: () => <Recovery flow="W1" message={copy.network} error discard={fn()} busy={false}
    backup={{ kind: "admin", buildUrl: () => "https://example.test/edit#draft" }} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const alert = canvas.getByRole("alert")
    await expect(alert).toHaveTextContent(copy.network)
    await expect(alert).not.toContainElement(canvas.getByRole("checkbox"))
    const card = canvas.getByRole("region")
    await expect(alert).not.toContainElement(card)
    await expect(within(card).getByText(copy.draft)).toBeVisible()
    await expect(within(card).getByText(copy.privateTag)).toBeVisible()
  },
}
export const SaveGate: Story = { render: () => <SaveConfirmation done={fn()} confirmed={false}><p>{copy.url}</p></SaveConfirmation> }
export const UnverifiedBadge: Story = { render: () => <SecurityBadge /> }
export const Slow: Story = {
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(new RegExp(copy.slow), {}, { timeout: 12000 })).toBeVisible()
  },
}
