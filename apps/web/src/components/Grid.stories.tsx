import { useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import type { FormDefinition } from "@sa/shared"
import { copy } from "../copy"
import { blankAnswer } from "../schedule/grid"
import { AnswerGrid, ResultGrid } from "./ResponseGrid"
import { ModeSelector, ScheduleEditor } from "./ScheduleEditor"

const form: FormDefinition = {
  title: "Story", mode: "date", dates: ["2026-12-01"], weekdays: [], times: [{ startMinutes: 540, endMinutes: 600 }],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
function ScheduleExample({ definition }: { definition: FormDefinition }) {
  const [draft, setDraft] = useState(definition)
  return <ScheduleEditor form={draft} change={setDraft} />
}
function ResponseExample() {
  const [body, setBody] = useState(() => blankAnswer(form))
  const [added, setAdded] = useState(new Set([0]))
  return <AnswerGrid form={form} body={body} added={added} onChange={answers => { setBody({ ...body, answers }); setAdded(new Set()) }} />
}
const meta = { title: "Schedule/Grids", component: ScheduleExample } satisfies Meta<typeof ScheduleExample>
export default meta
type Story = StoryObj<typeof meta>

export const Schedule: Story = {
  args: { definition: form }, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const cell = canvas.getByRole("button", { name: /09:00.*有効/ })
    await userEvent.click(cell)
    await expect(canvas.getByRole("button", { name: /09:00.*無効/ })).toBeVisible()
    await userEvent.click(canvas.getByRole("checkbox", { name: copy.axes }))
    await expect(canvas.getByRole("columnheader", { name: /12月1日/ })).toBeVisible()
  },
}
export const Weekdays: Story = { args: { definition: { ...form, mode: "weekday", dates: [], weekdays: [1, 3], disabledIndexes: [1] } } }
export const Answer: Story = {
  args: { definition: form }, render: () => <ResponseExample />, play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: /不可.*新しい候補/ }))
    await expect(canvas.getByRole("button", { name: /参加可$/ })).toBeVisible()
    await expect(canvas.queryByRole("button", { name: /新しい候補/ })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole("button", { name: copy.bulk }))
    const dialog = canvas.getByRole("dialog")
    await userEvent.click(within(dialog).getByRole("radio", { name: "調整可能" }))
    await userEvent.click(within(dialog).getByRole("button", { name: copy.apply }))
    await expect(canvas.getByRole("button", { name: /調整可能$/ })).toBeVisible()
  },
}
export const Results: Story = {
  args: { definition: form },
  render: () => <ResultGrid form={form} responses={[{ name: "A", answers: ["yes"] }, { name: "B", answers: ["maybe"] }]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole("button", { name: /○1 △1/ }))
    await expect(canvas.getByRole("dialog")).toBeVisible()
    await userEvent.keyboard("{Escape}")
    await userEvent.click(canvas.getByRole("button", { name: copy.none }))
    await expect(canvas.getByRole("button", { name: /○0 △0/ })).toBeVisible()
  },
}
export const LockedMode: Story = { args: { definition: form }, render: () => <ModeSelector mode="allday" /> }
