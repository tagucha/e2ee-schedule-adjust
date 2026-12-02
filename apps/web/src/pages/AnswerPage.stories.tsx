import { PageLayout } from "../components/PageLayout"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import { createSchedule, encodeBase64url, randomSeed } from "@sa/crypto"
import { answersCopy, copy, urlCopy } from "../copy"
import { errors } from "../copy/errors"
import { responseAccess } from "../copy/securityDetail"
import { definition, fixture } from "../storybook/fixtures"
import { bindCanvas, button, expectHeading, verify } from "../storybook/interactions"
import { assertNoOverflow } from "../storybook/layout"
import { StoryRuntime } from "../storybook/runtime"
import { AnswerPage } from "./AnswerPage"

const meta = {
  title: "Pages/Answer",
  component: AnswerPage,
  args: { id: "" },
  loaders: [async () => {
    const state = await fixture()
    state.scenario.navigation.assign(state.answer)
    return { state }
  }],
  render: (_, { loaded }) => <StoryRuntime scenario={(loaded.state as Awaited<ReturnType<typeof fixture>>).scenario}>
    {path => <PageLayout><AnswerPage id={path.split("/")[1]} /></PageLayout>}
  </StoryRuntime>,
} satisfies Meta<typeof AnswerPage>
export default meta
type Story = StoryObj<typeof meta>

export const BulkAnswer: Story = {
  loaders: [async () => {
    const state = await fixture({ form: { ...definition, title: "A".repeat(100), axesSwapped: true } })
    state.scenario.navigation.assign(state.answer)
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.answer)
    await expect(canvas.getByRole("textbox", { name: copy.name })).toHaveAccessibleDescription(`0/10 ${responseAccess}`)
    await expect(canvas.getByText(copy.unavailableCell)).toBeVisible()
    await expect(canvas.queryByRole("checkbox", { name: copy.axes })).not.toBeInTheDocument()
    await userEvent.click(button(canvas, /一括変更$/))
    assertNoOverflow(canvasElement)
    await userEvent.click(button(within(canvas.getByRole("dialog")), /調整可能/))
    await expect(button(canvas, /09:00.*調整可能$/)).toBeVisible()
    await expect(canvas.getByText(copy.unavailableCell)).toBeVisible()
  },
}
export const VersionConflict: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.answer)
    await userEvent.type(canvas.getByRole("textbox", { name: copy.name }), "Guest")
    await userEvent.click(button(canvas, /09:00.*不可$/))
    const state = loaded.state as Awaited<ReturnType<typeof fixture>>
    state.scenario.seed(await createSchedule(state.organizer, { ...state.form, dates: [...state.form.dates, "2030-08-02"] }, 2))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    await expect(await canvas.findByText(copy.changed)).toBeVisible()
    await expect(button(canvas, new RegExp(answersCopy.yes.label + "$"))).toBeVisible()
    await expect(await canvas.findAllByRole("button", { name: /新しい候補$/ })).toHaveLength(2)
  },
}
export const AllDay: Story = {
  loaders: [async () => {
    const state = await fixture({ form: { ...definition, mode: "allday", times: [], disabledIndexes: [], dates: ["2030-08-01", "2030-09-01"] } })
    state.scenario.navigation.assign(state.answer)
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.answer)
    const calendarTable = canvas.getByRole<HTMLTableElement>("table", { name: "2030年9月" })
    await expect(calendarTable).toBeVisible()
    await expect(getComputedStyle(calendarTable.rows[calendarTable.rows.length - 1].cells[0]).borderBottomWidth).toBe("1px")
    await userEvent.type(canvas.getByRole("textbox", { name: copy.name }), "Guest")
    await userEvent.click(button(canvas, /9月1日.*不可$/))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    await expectHeading(canvas, copy.answered)
  },
}
export const StorageUnavailable: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.answer)
    const { scenario } = loaded.state as Awaited<ReturnType<typeof fixture>>
    scenario.rejectWrite = () => true
    await userEvent.type(canvas.getByRole("textbox", { name: copy.name }), "Guest")
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    const confirm = await canvas.findByRole("checkbox", { name: copy.backupChecked })
    await expect(button(canvas, copy.answerSubmit)).toBeDisabled()
    await expect(canvasElement.querySelector("[data-slot=key-card][data-compact]")).toBeNull()
    await userEvent.click(confirm)
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    await expectHeading(canvas, copy.answered)
    await expect(button(canvas, copy.backAnswer)).toBeDisabled()
    const warning = canvas.getByText(copy.backupAfter)
    const card = canvas.getByRole("region", { name: urlCopy.response.label })
    const confirmation = canvas.getByRole("checkbox", { name: copy.backupChecked })
    await expect(warning.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(card.compareDocumentPosition(confirmation) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(confirmation)
    await expect(confirmation).toBeChecked()
    await expect(confirmation).toBeDisabled()
    await expect(confirmation.closest("label")).toHaveFocus()
    await expect(canvas.getByText(copy.backupDone)).toBeVisible()
    await expect(button(canvas, copy.backAnswer)).toBeEnabled()
  },
}

function errorStory(error: keyof typeof errors, setup: (state: Awaited<ReturnType<typeof fixture>>) => void): Story {
  return {
    loaders: [async () => {
      const state = await fixture({ answered: true })
      setup(state)
      return { state }
    }],
    play: async ({ canvasElement }) => expectHeading(bindCanvas(canvasElement), errors[error][0]),
  }
}
export const MissingKey = errorStory("A1", ({ scenario, answer }) => scenario.navigation.assign(answer.split("#")[0]))
export const MalformedKey = errorStory("A2", ({ scenario, answer }) => scenario.navigation.assign(answer.split("#")[0] + "#bad"))
export const WrongSchedule = errorStory("A3", ({ scenario, answer, schedule }) => {
  scenario.fail("R1", Response.json({ ...schedule, scheduleId: encodeBase64url(randomSeed()) }))
  scenario.navigation.assign(answer)
})
export const InvalidSchedule = errorStory("A4", ({ scenario, schedule, answer }) => {
  scenario.seed({ ...schedule, form: { ...schedule.form, signature: "A".repeat(schedule.form.signature.length) } })
  scenario.navigation.assign(answer)
})
export const ResponseUnavailable = errorStory("A5a", ({ scenario, edit }) => { scenario.fail("R2", "internal_error"); scenario.navigation.assign(edit) })
export const InvalidResponse = errorStory("A5b", ({ scenario, schedule, response, edit }) => {
  scenario.seed(schedule, [{ ...response, signature: "A".repeat(response.signature.length) }])
  scenario.navigation.assign(edit)
})
export const NotFound = errorStory("A6", ({ scenario, answer }) => { scenario.fail("R1", "not_found"); scenario.navigation.assign(answer) })
export const Offline = errorStory("A7", ({ scenario, answer }) => { scenario.fail("R1", "offline"); scenario.navigation.assign(answer) })
export const UpdateRejected: Story = {
  loaders: [async () => {
    const state = await fixture({ answered: true })
    state.scenario.navigation.assign(state.edit)
    state.scenario.fail("W3", "auth_invalid")
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.editAnswer)
    await verify(canvas)
    await userEvent.click(button(canvas, copy.updateSubmit))
    await expectHeading(canvas, errors.A8[0])
  },
}
