import { useState } from "react"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fireEvent, userEvent, within } from "storybook/test"
import { MAX_DATES } from "@sa/shared"
import type { FormDefinition, ResponseBody } from "@sa/shared"
import { calendar, copy, selectedDates } from "../copy"
import { blankAnswer, candidateLabel, initialCalendarMonth } from "../schedule/grid"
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
  return <AnswerGrid form={form} body={body} added={new Set([0])} onChange={answers => setBody({ ...body, answers })} />
}

function CalendarExample({ width = 1280 }: { width?: number }) {
  const responses: ResponseBody[] = Array.from({ length: 200 }, (_, index) => ({
    name: String(index + 1).padStart(10, "G"),
    answers: dates.map(() => index < 100 ? "yes" : "maybe"),
  }))
  return <main className="@container" style={{ width, maxWidth: "100%" }}><ResultGrid form={form} responses={responses} /></main>
}
const meta = { title: "Schedule/Calendars", component: CalendarExample, parameters: { layout: "fullscreen" } } satisfies Meta<typeof CalendarExample>
export default meta
type Story = StoryObj<typeof meta>

export const Picker: Story = {
  render: () => <PickerExample />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const selected = canvas.getByRole("button", { name: candidateLabel(dates[0]), pressed: true })
    await expect(selected).toHaveTextContent(/^1$/)
    await expect(selected.getBoundingClientRect().width).toBeGreaterThanOrEqual(44)
    await expect(getComputedStyle(selected).fontWeight).toBe("700")
    await expect(getComputedStyle(selected).boxShadow).toMatch(/5px inset, .*7px inset/)
    canvas.getByRole("region", { name: "2030年9月" }).focus()
    await userEvent.tab()
    await expect(selected).toHaveFocus()
    await expect(getComputedStyle(selected).outlineWidth).toBe("3px")
    await expect(getComputedStyle(selected).outlineOffset).toBe("-3px")
    await expect(getComputedStyle(selected).boxShadow).toMatch(/5px inset, .*7px inset/)

    const remove = canvas.getByRole("button", { name: calendar.removeMonth("2030年9月") })
    await expect(remove).toHaveTextContent(/^$/)
    await expect(remove.querySelector("svg")).toBeInTheDocument()
    await expect(remove.getBoundingClientRect().width).toBe(44)
    await expect(remove.getBoundingClientRect().height).toBe(44)
    await userEvent.click(remove)
    await expect(canvas.queryByRole("region")).not.toBeInTheDocument()
    await expect(canvas.getByText(calendar.noMonths)).toBeVisible()
    await expect(canvas.getByRole("status")).toHaveTextContent(selectedDates(0, MAX_DATES))

    const input = canvas.getByLabelText(calendar.month)
    await expect(input).toHaveFocus()
    await fireEvent.change(input, { target: { value: "2030-09" } })
    await userEvent.click(canvas.getByRole("button", { name: calendar.addMonth }))
    await expect(canvas.queryByText(calendar.noMonths)).not.toBeInTheDocument()
    await expect(canvas.getByRole("button", { name: candidateLabel(dates[0]), pressed: false })).toBeVisible()
  },
}
export const RemoveInitialMonth: Story = {
  render: () => <CalendarPicker dates={[]} onChange={() => {}} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const initial = initialCalendarMonth(undefined, new Date())
    const month = `${initial.getUTCFullYear()}年${initial.getUTCMonth() + 1}月`
    await userEvent.click(canvas.getByRole("button", { name: calendar.removeMonth(month) }))
    await expect(canvas.queryByRole("region")).not.toBeInTheDocument()
    await expect(canvas.getByText(calendar.noMonths)).toBeVisible()
    await expect(canvas.getByLabelText(calendar.month)).toHaveFocus()
  },
}
export const Answer: Story = { render: () => <AnswerExample /> }

const keyboardCheck: NonNullable<Story["play"]> = async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const region = canvas.getByRole("region", { name: "2030年9月" })
  const buttons = within(region).getAllByRole("button", { name: /○ 100 △ 100/ })
  const check = async (button: HTMLElement) => {
    await expect(button).toHaveFocus()
    const view = region.getBoundingClientRect()
    const cell = button.getBoundingClientRect()
    const counts = button.querySelector("[data-slot=count-marks]")?.getBoundingClientRect()
    if (!counts) throw new Error("Missing count marks")
    await expect(cell.left).toBeGreaterThanOrEqual(view.left - 1)
    await expect(cell.right).toBeLessThanOrEqual(view.right + 1)
    await expect(cell.width).toBeGreaterThanOrEqual(44)
    await expect(cell.height).toBeGreaterThanOrEqual(44)
    await expect(counts.width).toBeLessThanOrEqual(cell.width)
    await expect(getComputedStyle(button.querySelector("[data-slot=count-marks]") as Element).whiteSpace).toBe("nowrap")
  }
  region.focus()
  for (const button of buttons) { await userEvent.tab(); await check(button) }
  for (const button of buttons.slice(0, -1).reverse()) { await userEvent.tab({ shift: true }); await check(button) }
}

export const Results: Story = { play: keyboardCheck }
export const ResultsWithLargerText: Story = {
  beforeEach: () => {
    const root = document.documentElement
    const previous = root.style.fontSize
    root.style.fontSize = "200%"
    return () => { root.style.fontSize = previous }
  },
  play: keyboardCheck,
}
export const ResultDetailsMax: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getAllByRole("button", { name: /○ 100 △ 100/ })[0])
    const dialog = canvas.getByRole("dialog")
    await expect(within(dialog).getAllByRole("listitem")).toHaveLength(200)
    const body = dialog.querySelector("[data-slot=dialog-body]")
    await expect(body).toHaveAttribute("tabindex", "0")
    await userEvent.tab({ shift: true })
    await expect(body).toHaveFocus()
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
