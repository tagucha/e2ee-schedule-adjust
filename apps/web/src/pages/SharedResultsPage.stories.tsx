import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent } from "storybook/test"
import { PageLayout } from "../components/PageLayout"
import { copy } from "../copy"
import { sharedCopy } from "../copy/shared"
import { bindCanvas, button, expectHeading } from "../storybook/interactions"
import { StoryRuntime } from "../storybook/runtime"
import { sharedFixture } from "../storybook/sharedFixture"
import { SharedResultsPage } from "./SharedResultsPage"

const meta = {
  title: "Pages/Shared Results",
  component: SharedResultsPage,
  args: { id: "", admin: false },
  render: (_, { loaded }) => {
    const { scenario, id, admin } = loaded.state as Awaited<ReturnType<typeof sharedFixture>>
    return <StoryRuntime scenario={scenario}>{() => <PageLayout><SharedResultsPage id={id} admin={admin} /></PageLayout>}</StoryRuntime>
  },
} satisfies Meta<typeof SharedResultsPage>
export default meta
type Story = StoryObj<typeof meta>

const fixture = (options?: Parameters<typeof sharedFixture>[0]) => async () => ({ state: await sharedFixture(options) })

export const Empty: Story = {
  loaders: [fixture()],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(copy.noAnswers)).toBeVisible()
    await expect(button(canvas, copy.answer)).toBeEnabled()
  },
}

export const FiveResponses: Story = {
  loaders: [fixture({ count: 5 })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, sharedCopy.results)
    await expect(canvas.getAllByRole("switch")).toHaveLength(5)
  },
}

export const AtLimit: Story = {
  loaders: [fixture({ count: 200 })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(sharedCopy.cap)).toBeVisible()
    await expect(button(canvas, copy.answer)).toBeDisabled()
    await expect(canvas.getAllByRole("switch")).toHaveLength(200)
  },
}

export const Answered: Story = {
  loaders: [fixture({ count: 5, own: true })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByRole("switch", { name: /Guest 1 .*あなた/ })).toBeChecked()
    await expect(button(canvas, copy.editAnswer)).toBeEnabled()
    await userEvent.click(canvas.getAllByRole("button", { name: /詳細を開く$/ })[0])
    await expect(await canvas.findByRole("dialog", { name: /回答の内訳$/ })).toHaveTextContent("あなた")
  },
}

export const DeleteAdmin: Story = {
  loaders: [fixture({ count: 5, admin: true })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(copy.bookmark)).toBeVisible()
    await expect(button(canvas, copy.remove)).toBeEnabled()
  },
}

export const SecurityDetails: Story = {
  loaders: [fixture({ count: 5 })],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await userEvent.click(await canvas.findByRole("button", { name: /ブラウザ内で暗号化/ }))
    const panel = await canvas.findByRole("dialog", { name: copy.securityHeading })
    await userEvent.click(panel.querySelector("summary")!)
    await expect(panel).toHaveTextContent("回答ごとの編集用トークン（サーバー側で照合）")
  },
}
