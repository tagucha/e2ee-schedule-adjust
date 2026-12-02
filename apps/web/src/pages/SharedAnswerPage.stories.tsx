import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent } from "storybook/test"
import { PageLayout } from "../components/PageLayout"
import { copy } from "../copy"
import { sharedCopy } from "../copy/shared"
import { bindCanvas, button, expectHeading, verify } from "../storybook/interactions"
import { StoryRuntime } from "../storybook/runtime"
import { sharedFixture } from "../storybook/sharedFixture"
import { SharedAnswerPage } from "./SharedAnswerPage"

const meta = {
  title: "Pages/Shared Answer",
  component: SharedAnswerPage,
  args: { id: "" },
  render: (_, { loaded }) => {
    const { scenario, id } = loaded.state as Awaited<ReturnType<typeof sharedFixture>>
    return <StoryRuntime scenario={scenario}>{() => <PageLayout><SharedAnswerPage id={id} /></PageLayout>}</StoryRuntime>
  },
} satisfies Meta<typeof SharedAnswerPage>
export default meta
type Story = StoryObj<typeof meta>

const fixture = (options?: Parameters<typeof sharedFixture>[0]) => async () => ({ state: await sharedFixture({ ...options, answer: true }) })

export const NewAnswer: Story = {
  loaders: [fixture()],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByRole("textbox", { name: copy.name })).toHaveValue("")
    await expect(canvas.getAllByRole("button", { name: /不可$/ })[0]).toBeVisible()
  },
}

export const Edit: Story = {
  loaders: [fixture({ count: 5, own: true })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByRole("textbox", { name: copy.name })).toHaveValue("Guest 1")
    await expect(canvas.getByRole("region", { name: copy.responseEditUrl })).toBeVisible()
  },
}

export const AtLimit: Story = {
  loaders: [fixture({ count: 200 })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(sharedCopy.cap)).toBeVisible()
    await expect(button(canvas, copy.answerSubmit)).toBeDisabled()
  },
}

function completion(editing = false, saveFailure = false): Story {
  return {
    loaders: [fixture(editing ? { count: 5, own: true } : undefined)],
    play: async ({ canvasElement, loaded }) => {
      const canvas = bindCanvas(canvasElement)
      const { scenario } = loaded.state as Awaited<ReturnType<typeof sharedFixture>>
      if (saveFailure) scenario.rejectWrite = key => key.startsWith("sa:shared-response:")
      await userEvent.type(await canvas.findByRole("textbox", { name: copy.name }), "確認")
      await verify(canvas)
      await userEvent.click(button(canvas, editing ? copy.updateSubmit : copy.answerSubmit))
      await expectHeading(canvas, editing ? copy.updated : copy.answered)
      const card = canvas.getByRole("region", { name: "回答編集用URL" })
      await expect(card.querySelector("code")).toHaveTextContent("#••••••••••••")
      if (saveFailure) {
        await expect(button(canvas, sharedCopy.back)).toBeDisabled()
        await expect(button(canvas, copy.editAnswer)).toBeDisabled()
        const confirmation = canvas.getByRole("checkbox", { name: copy.backupChecked })
        await userEvent.click(confirmation)
        await expect(confirmation).toBeChecked()
        await expect(button(canvas, sharedCopy.back)).toBeEnabled()
        await expect(button(canvas, copy.editAnswer)).toBeEnabled()
      }
    },
  }
}

export const LostReply: Story = {
  loaders: [fixture()],
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    const { scenario, id } = loaded.state as Awaited<ReturnType<typeof sharedFixture>>
    const send = scenario.api.createSharedResponse
    scenario.api.createSharedResponse = async (...args) => {
      const result = await send(...args)
      return result.ok ? { ok: false, status: 0 } : result
    }
    await userEvent.type(await canvas.findByRole("textbox", { name: copy.name }), "Guest")
    await verify(canvas)
    await userEvent.click(button(canvas, copy.answerSubmit))
    await expectHeading(canvas, copy.answered)
    await expect(scenario.storage.has(`sa:pending-shared-answer:${id}`)).toBe(false)
    await expect(scenario.storage.has(`sa:shared-response:${id}`)).toBe(true)
  },
}

export const Sent: Story = completion()
export const Updated: Story = completion(true)
export const StorageUnavailable: Story = completion(false, true)
