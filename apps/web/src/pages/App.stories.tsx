import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import { App } from "../App"
import { answersCopy, appTitle, calendar, copy } from "../copy"
import { day } from "../storybook/fixtures"
import { bindCanvas, button, expectHeading, selectDate, urlFromCard, verify } from "../storybook/interactions"
import type { Scenario } from "../storybook/runtime"
import { createScenario, StoryRuntime } from "../storybook/runtime"

const meta = {
  title: "Pages/App",
  component: App,
  loaders: [() => ({ scenario: createScenario() })],
  render: (_, { loaded }) => <StoryRuntime scenario={(loaded.scenario as Scenario)}>{() => <App />}</StoryRuntime>,
} satisfies Meta<typeof App>
export default meta
type Story = StoryObj<typeof meta>

export const FullFlow: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    const scenario = loaded.scenario as Scenario
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.title }), "Full flow")
    await selectDate(canvas, day)
    await userEvent.click(button(canvas, calendar.addTime))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.createSubmit))
    await expectHeading(canvas, copy.created)
    const answer = await urlFromCard(canvas, "answer")
    const admin = await urlFromCard(canvas, "admin")
    await userEvent.click(button(canvas, copy.editLink))
    await expectHeading(canvas, copy.edit)
    await selectDate(canvas, "2030-08-02")
    await verify(canvas)
    await userEvent.click(button(canvas, copy.save))
    await expect(await canvas.findByText(copy.saved)).toBeVisible()
    scenario.navigation.assign(answer.replace("/answer#", "/answer/#"))
    await expectHeading(canvas, copy.answer)
    const name = canvas.getByRole("textbox", { name: copy.name })
    await expect(name).not.toHaveFocus()
    await userEvent.type(name, "Guest")
    await userEvent.click(button(canvas, /8月1日.*一括変更$/))
    const bulk = within(canvas.getByRole("dialog"))
    await userEvent.click(button(bulk, answersCopy.yes.mark + " " + answersCopy.yes.label))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    await expectHeading(canvas, copy.answered)
    const edit = await urlFromCard(canvas, "response")
    scenario.navigation.assign(edit)
    await expectHeading(canvas, copy.editAnswer)
    await userEvent.clear(canvas.getByRole("textbox", { name: copy.name }))
    await userEvent.type(canvas.getByRole("textbox", { name: copy.name }), "Updated")
    await verify(canvas)
    await userEvent.click(button(canvas, copy.updateSubmit))
    await expectHeading(canvas, copy.updated)
    scenario.navigation.assign(admin.replace("/edit#", "/edit/#"))
    await expect(await canvas.findByRole("heading", { name: /集計結果/ })).toBeVisible()
    await userEvent.click(canvas.getByRole("checkbox", { name: copy.axes }))
    await expect(canvas.getByRole("columnheader", { name: /8月1日/ })).toBeVisible()
    const cell = button(canvas, /8月1日.*参加可 1\s*人、調整可能 0\s*人。詳細を開く$/)
    await expect(cell.parentElement).toHaveStyle({ backgroundColor: "rgb(244, 243, 237)" })
    await userEvent.click(canvas.getByRole("switch", { name: "Updated" }))
    await expect(canvas.getByText(copy.noFilter)).toBeVisible()
    await expect(canvasElement.querySelectorAll("dialog:modal")).toHaveLength(0)
    await userEvent.click(button(canvas, /8月1日.*参加可 0\s*人、調整可能 0\s*人。詳細を開く$/))
    const detail = within(canvas.getByRole("dialog"))
    await expect(detail.getByText("Updated")).toBeVisible()
    await userEvent.click(button(detail, copy.close))
    await userEvent.click(button(canvas, copy.remove))
    const deletion = within(canvas.getByRole("dialog", { name: copy.remove }))
    await expect(button(deletion, copy.cancel)).toHaveFocus()
    await verify(deletion)
    await userEvent.click(button(deletion, copy.remove))
    await expectHeading(canvas, appTitle)
  },
}
