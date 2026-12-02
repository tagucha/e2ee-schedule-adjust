import { useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import type { FormDefinition, ResponseBody } from "@sa/shared"
import { copy } from "../copy"
import { blankAnswer } from "../schedule/grid"
import { KeyUrlCard } from "./common"
import { AnswerGrid, ResultGrid } from "./ResponseGrid"
import { CalendarPicker } from "./ScheduleEditor"

const dates = ["2030-09-01", "2030-09-02", "2030-09-03", "2030-09-04", "2030-09-05", "2030-09-06", "2030-09-07"]
const form: FormDefinition = {
  title: "Calendar", mode: "allday", dates, weekdays: [], times: [],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}

function PickerExample() {
  const [selected, setSelected] = useState(dates.slice(0, 1))
  return <CalendarPicker dates={selected} onChange={setSelected} />
}

function AnswerExample() {
  const [body, setBody] = useState(() => blankAnswer(form))
  return <AnswerGrid form={form} body={body} added={new Set()} onChange={answers => setBody({ ...body, answers })} />
}

function CalendarExample({ width = 1280 }: { width?: number }) {
  const responses: ResponseBody[] = Array.from({ length: 200 }, (_, index) => ({
    name: String(index + 1).padStart(10, "G"),
    answers: dates.map(() => index < 110 ? "yes" : "maybe"),
  }))
  return <main style={{ width, maxWidth: "100%" }}><ResultGrid form={form} responses={responses} /></main>
}
const meta = { title: "Schedule/Calendars", component: CalendarExample, parameters: { layout: "fullscreen" } } satisfies Meta<typeof CalendarExample>
export default meta
type Story = StoryObj<typeof meta>

export const Picker: Story = { render: () => <PickerExample /> }
export const Answer: Story = { render: () => <AnswerExample /> }

const keyboardCheck: NonNullable<Story["play"]> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const region = canvas.getByRole("region", { name: "2030年9月" })
  const buttons = within(region).getAllByRole("button", { name: /○ 110 △ 90/ })
  const check = async (button: HTMLElement) => {
    await expect(button).toHaveFocus()
    const view = region.getBoundingClientRect()
    const cell = button.getBoundingClientRect()
    const counts = button.querySelector(".count-marks")?.getBoundingClientRect()
    if (!counts) throw new Error("Missing count marks")
    await expect(cell.left).toBeGreaterThanOrEqual(view.left - 1)
    await expect(cell.right).toBeLessThanOrEqual(view.right + 1)
    await expect(cell.width).toBeGreaterThanOrEqual(44)
    await expect(cell.height).toBeGreaterThanOrEqual(44)
    await expect(counts.width).toBeLessThanOrEqual(cell.width)
    await expect(getComputedStyle(button.querySelector(".count-marks") as Element).whiteSpace).toBe("nowrap")
  }
  region.focus()
  for (const button of buttons) { await userEvent.tab(); await check(button) }
  for (const button of buttons.slice(0, -1).reverse()) { await userEvent.tab({ shift: true }); await check(button) }
}

export const Results: Story = { play: keyboardCheck }
export const ResultDetailsMax: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getAllByRole("button", { name: /○ 110 △ 90/ })[0])
    await expect(within(canvas.getByRole("dialog")).getAllByRole("listitem")).toHaveLength(200)
  },
}
export const Results320: Story = { args: { width: 320 }, play: keyboardCheck }
export const Results390: Story = { args: { width: 390 }, play: keyboardCheck }

export const CompactCopyFailure: Story = {
  render: () => <KeyUrlCard kind="admin" compact buildUrl={() => "https://example.test/edit#test"} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard")
    Object.defineProperty(navigator, "clipboard", {
      configurable: true, value: { writeText: () => Promise.reject(new Error("Denied")) },
    })
    try {
      await userEvent.click(canvas.getByRole("button", { name: /コピー$/ }))
      const show = canvas.getByRole("button", { name: copy.reveal })
      await expect(show).toHaveFocus()
      await userEvent.click(show)
      await expect(canvas.getByText("https://example.test/edit#test")).toHaveFocus()
      await expect(window.getSelection()?.toString()).toBe("https://example.test/edit#test")
    } finally {
      if (previous) Object.defineProperty(navigator, "clipboard", previous)
      else Reflect.deleteProperty(navigator, "clipboard")
    }
  },
}
