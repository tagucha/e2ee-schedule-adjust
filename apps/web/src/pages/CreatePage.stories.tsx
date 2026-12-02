import { PageLayout } from "../components/PageLayout"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, fireEvent, userEvent, within } from "storybook/test"
import { calendar, copy, fullWeekdays, securityLabel, selectedDates, urlCopy } from "../copy"
import { sharedCopy } from "../copy/shared"
import { technicalHeading } from "../copy/securityDetail"
import { candidateLabel } from "../schedule/grid"
import { assertNoOverflow, assertNoOverlap } from "../storybook/layout"
import { day } from "../storybook/fixtures"
import { bindCanvas, button, expectHeading, selectDate, showMonth, verify } from "../storybook/interactions"
import type { Scenario } from "../storybook/runtime"
import { createScenario, StoryRuntime } from "../storybook/runtime"
import { CreatePage } from "./CreatePage"

const meta = {
  title: "Pages/Create",
  component: CreatePage,
  loaders: [() => ({ scenario: createScenario() })],
  render: (_, { loaded }) => <StoryRuntime scenario={(loaded.scenario as Scenario)}>{() => <CreatePageContent />}</StoryRuntime>,
} satisfies Meta<typeof CreatePage>

function CreatePageContent() {
  return <PageLayout><CreatePage /></PageLayout>
}

export default meta
type Story = StoryObj<typeof meta>

export const ProtectionFocus: Story = {
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    const title = canvas.getByRole("textbox", { name: copy.title })
    const badge = button(canvas, securityLabel(copy.encrypted))
    const panel = canvas.getByRole("dialog", { hidden: true })
    const titleFocusEvents: FocusEvent[] = []
    const recordTitleFocus = (event: FocusEvent) => titleFocusEvents.push(event)
    const focusedBeforeOpen: (Element | null)[] = []
    panel.addEventListener("beforetoggle", () => focusedBeforeOpen.push(document.activeElement), { once: true })

    await userEvent.click(title)
    await expect(title).toHaveFocus()
    title.addEventListener("focus", recordTitleFocus)
    // Simulate pointer activation on browsers that do not focus clicked buttons.
    await fireEvent.click(badge)
    await expect(panel).toBeVisible()
    await expect(focusedBeforeOpen).toEqual([badge])
    await expect(within(panel).getByRole("heading", { name: copy.securityHeading })).toHaveFocus()
    await expect(title).not.toHaveFocus()
    await expect(within(panel).getByText(technicalHeading)).toBeVisible()
    assertNoOverflow(canvasElement)
    assertNoOverlap(canvasElement)
    await userEvent.click(within(panel).getByRole("button", { name: copy.close }))
    await expect(panel).not.toBeVisible()
    await expect(badge).toHaveFocus()
    await expect(title).not.toHaveFocus()
    title.removeEventListener("focus", recordTitleFocus)
    await expect(titleFocusEvents).toHaveLength(0)
    await userEvent.click(badge)
    await expect(panel).toBeVisible()
  },
}

export const Dates: Story = {
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    const title = await canvas.findByRole("textbox", { name: copy.title })
    await expect(title).not.toHaveFocus()
    await userEvent.type(title, "Date schedule")
    const timeChip = () => canvas.queryByRole("button", { name: `09:00–10:00 ${copy.delete}` })
    await expect(timeChip()).not.toBeInTheDocument()
    await expect(canvas.getByText(selectedDates(0, 31))).toBeVisible()
    await userEvent.click(canvas.getByRole("radio", { name: copy.allday }))
    await expect(canvas.getByText(selectedDates(0, 31))).toBeVisible()
    await userEvent.click(canvas.getByRole("radio", { name: copy.date }))
    await expect(timeChip()).not.toBeInTheDocument()
    const verification = canvas.getByRole("group", { name: copy.verification })
    await expect(verification).toBeVisible()
    await expect(canvas.queryByRole("heading", { name: copy.verification })).not.toBeInTheDocument()
    await expect(button(canvas, copy.createSubmit)).toBeDisabled()
    await verify(canvas)
    await expect(button(canvas, copy.createSubmit)).toBeDisabled()
    await selectDate(canvas, day)
    await expect(canvas.getByRole("button", { name: candidateLabel(day), pressed: true })).toBeVisible()
    await expect(canvas.getByText(selectedDates(1, 31))).toBeVisible()
    await expect(button(canvas, copy.createSubmit)).toBeDisabled()
    await userEvent.click(button(canvas, calendar.addTime))
    await expect(canvas.getByRole("heading", { name: copy.dateAxis + copy.vertical })).toBeVisible()
    const grid = within(canvas.getByRole("region", { name: copy.candidateAvailability }))
    const dateRow = grid.getByRole("rowheader", { name: /2030年/ })
    await expect(dateRow).toBeVisible()
    await expect(dateRow).toHaveStyle({ verticalAlign: "middle" })
    const axes = canvas.getByRole("checkbox", { name: copy.axes })
    await userEvent.click(axes)
    await expect(canvas.getByRole("heading", { name: copy.dateAxis + copy.horizontal })).toBeVisible()
    await expect(grid.getByRole("columnheader", { name: /2030年/ })).toBeVisible()
    for (const header of grid.getAllByRole("columnheader")) {
      await expect(header).toHaveStyle({ verticalAlign: "bottom", paddingBottom: "6px" })
    }
    await userEvent.click(axes)
    const slot = canvas.getByRole("button", { name: /09:00/, pressed: true })
    await userEvent.click(slot)
    await expect(slot).toHaveAttribute("aria-pressed", "false")
    await expect(button(canvas, copy.createSubmit)).toBeDisabled()
    await userEvent.click(slot)
    await userEvent.selectOptions(canvas.getByLabelText(calendar.step), "15")
    await expect(canvas.getByLabelText(copy.end)).toHaveValue("10:15")
    await userEvent.click(button(canvas, calendar.addTime))
    await expect(canvas.getByLabelText(copy.start)).toHaveValue("10:15")
    await userEvent.selectOptions(canvas.getByLabelText(calendar.step), "custom")
    await fireEvent.change(canvas.getByLabelText(calendar.minutes), { target: { value: "1.5" } })
    await expect(button(canvas, calendar.addTime)).toBeDisabled()
    await expect(canvas.getByText(calendar.invalidStep)).toBeVisible()
    assertNoOverflow(canvasElement)
    assertNoOverlap(canvasElement)
    await userEvent.selectOptions(canvas.getByLabelText(calendar.step), "15")
    await fireEvent.change(canvas.getByLabelText(copy.start), { target: { value: "23:45" } })
    await expect(canvas.getByLabelText(copy.end)).toHaveAttribute("type", "time")
    await expect(canvas.getByLabelText(copy.end)).toHaveValue("00:00")
    await userEvent.click(button(canvas, calendar.addTime))
    await expect(canvas.getByRole("columnheader", { name: "23:45–24:00" })).toBeVisible()
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
  },
}
export const SharedCreated: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    const scenario = loaded.scenario as Scenario
    await expect(canvas.getByRole("radio", { name: sharedCopy.audience[0] })).toBeChecked()
    await expect(canvas.queryByText(sharedCopy.immutable)).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole("radio", { name: sharedCopy.audience[1] }))
    await expect(canvas.getByText(sharedCopy.immutable)).toBeVisible()
    await userEvent.type(canvas.getByRole("textbox", { name: copy.title }), "Shared schedule")
    await userEvent.click(canvas.getByRole("radio", { name: copy.allday }))
    await selectDate(canvas, day)
    scenario.rejectWrite = key => key.startsWith("sa:shared-admin:")
    await verify(canvas)
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
    await expect(canvas.getByRole("region", { name: urlCopy.delete.label }).querySelector("code")).toHaveTextContent("#••••••••••••")
    await expect(canvas.getByRole("region", { name: urlCopy.share.label }).querySelector("code")).toHaveTextContent(/#[-\w]{43}$/)
    await expect(button(canvas, copy.newSchedule)).toBeDisabled()
    await expect(canvas.getByText(sharedCopy.saveWarning)).toBeVisible()
    await userEvent.click(canvas.getByRole("checkbox", { name: copy.backupChecked }))
    await expect(button(canvas, copy.newSchedule)).toBeEnabled()
    await userEvent.click(button(canvas, new RegExp(sharedCopy.open)))
    await expect(scenario.navigation.pathname).toMatch(/^\/[-\w]{43}\/shared-admin$/)
    await expect(scenario.navigation.hash).toMatch(/^#[-\w]{43}$/)
  },
}

export const Weekday: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.title }), "Weekday schedule")
    await userEvent.click(canvas.getByRole("radio", { name: copy.weekday }))
    await expectHeading(canvas, copy.weekdayAxis + copy.vertical)
    await expectHeading(canvas, copy.timesAxis + copy.horizontal)
    await expect(canvas.queryByRole("checkbox", { name: new RegExp(fullWeekdays.join("|")), checked: true })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole("checkbox", { name: fullWeekdays[1] }))
    await verify(canvas)
    await expect(button(canvas, copy.createSubmit)).toBeDisabled()
    await userEvent.click(button(canvas, calendar.addTime))
    await expect(canvas.getByRole("columnheader", { name: "09:00–10:00" })).toBeVisible()
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
    const scenario = loaded.scenario as Scenario
    await userEvent.click(button(canvas, copy.editLink))
    await expect(scenario.navigation.pathname).toMatch(/^\/[\w-]{43}\/edit$/)
    await expect(scenario.navigation.hash).toBe("")
  },
}
export const AllDay: Story = {
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.title }), "All day schedule")
    await userEvent.click(canvas.getByRole("radio", { name: copy.allday }))
    const august = await showMonth(canvas, 2030, 8)
    const september = await showMonth(canvas, 2030, 9)
    for (const date of august.getAllByRole("button")) await userEvent.click(date)
    await expect(canvas.getByText(selectedDates(31, 31))).toBeVisible()
    await expect(button(september, candidateLabel("2030-09-01"))).toBeDisabled()
    await expect(canvas.getByText(calendar.dateLimit)).toBeVisible()
    await userEvent.click(canvas.getByRole("radio", { name: copy.date }))
    await expect(button(september, candidateLabel("2030-09-01"))).toBeDisabled()
    await expect(button(august, candidateLabel(day))).toBeEnabled()
    await userEvent.click(canvas.getByRole("radio", { name: copy.allday }))
    assertNoOverflow(canvasElement)
    await verify(canvas)
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
  },
}
export const SaveGate: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    const scenario = loaded.scenario as Scenario
    scenario.rejectWrite = (key: string) => key.startsWith("sa:master:")
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.title }), "Save gate")
    await selectDate(canvas, day)
    await userEvent.click(button(canvas, calendar.addTime))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
    await expect(button(canvas, copy.newSchedule)).toBeDisabled()
    await expect(button(canvas, copy.editLink)).toBeEnabled()
    const warning = canvas.getByText(copy.backupAfter)
    const card = canvas.getByRole("region", { name: urlCopy.admin.label })
    const confirmation = canvas.getByRole("checkbox", { name: copy.backupChecked })
    await expect(warning.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(card.compareDocumentPosition(confirmation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(confirmation)
    await expect(confirmation).toBeChecked()
    await expect(confirmation).toBeDisabled()
    await expect(confirmation.closest("label")).toHaveFocus()
    await expect(canvas.getByText(copy.backupDone)).toBeVisible()
    await expect(button(canvas, copy.newSchedule)).toBeEnabled()
    await userEvent.click(button(canvas, copy.editLink))
    await expect(scenario.navigation.pathname).toMatch(/^\/[\w-]{43}\/edit$/)
    await expect(scenario.navigation.hash).toMatch(/^#[\w-]{43}$/)
  },
}
export const Pending: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    const scenario = loaded.scenario as Scenario
    scenario.fail("W1", "offline")
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.title }), "Pending schedule")
    await selectDate(canvas, day)
    await userEvent.click(button(canvas, calendar.addTime))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.createSubmit))
    await canvas.findByRole("button", { name: copy.checkResult })
    scenario.navigation.reload()
    await canvas.findByText(copy.pendingCreate)
    await userEvent.click(await canvas.findByRole("button", { name: copy.discard }))
    const dialog = within(canvas.getByRole("dialog"))
    await userEvent.click(button(dialog, copy.discard))
    await expect(await canvas.findByRole("textbox", { name: copy.title })).toBeVisible()
  },
}

export const CalendarModes: Story = {
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await selectDate(canvas, day)
    await selectDate(canvas, "2030-09-01")
    await showMonth(canvas, 2030, 10)

    for (const mode of [copy.allday, copy.date, copy.weekday, copy.date]) {
      await userEvent.click(canvas.getByRole("radio", { name: mode }))
      if (mode === copy.weekday) continue
      await expect(canvas.getByRole("heading", { name: mode === copy.allday ? copy.dates : copy.dateAxis + copy.vertical })).toBeVisible()
      await expect(canvas.getByRole("region", { name: "2030年10月" })).toBeVisible()
      for (const date of [day, "2030-09-01"]) {
        await expect(canvas.getByRole("button", { name: candidateLabel(date), pressed: true })).toBeVisible()
      }
      assertNoOverflow(canvasElement)
      assertNoOverlap(canvasElement)
    }

    await userEvent.click(button(canvas, calendar.addTime))
    const remainingSlot = `${candidateLabel("2030-09-01")} 09:00–10:00`
    await userEvent.click(button(canvas, remainingSlot))
    await userEvent.click(button(canvas, calendar.removeMonth("2030年8月")))
    await expect(canvas.queryByRole("region", { name: "2030年8月" })).not.toBeInTheDocument()
    await expect(canvas.queryByRole("rowheader", { name: candidateLabel(day) })).not.toBeInTheDocument()
    await expect(button(canvas, remainingSlot)).toHaveAttribute("aria-pressed", "false")
    await expect(canvas.getByText(selectedDates(1, 31))).toBeVisible()
  },
}
