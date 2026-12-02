import { PageLayout } from "../components/PageLayout"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { expect, userEvent, within } from "storybook/test"
import { createSchedule, encodeBase64url, randomSeed } from "@sa/crypto"
import { copy, urlCopy } from "../copy"
import { errors } from "../copy/errors"
import { definition, fixture } from "../storybook/fixtures"
import { bindCanvas, button, expectHeading, verify } from "../storybook/interactions"
import { assertNoOverflow } from "../storybook/layout"
import { StoryRuntime } from "../storybook/runtime"
import { ManagePage } from "./ManagePage"

type Fixture = Awaited<ReturnType<typeof fixture>>
const meta = {
  title: "Pages/Manage",
  component: ManagePage,
  args: { id: "" },
  loaders: [async () => {
    const state = await fixture()
    state.scenario.navigation.assign(state.admin)
    return { state }
  }],
  render: (_, { loaded }) => <StoryRuntime scenario={(loaded.state as Awaited<ReturnType<typeof fixture>>).scenario}>
    {path => <PageLayout><ManagePage id={path.split("/")[1]} /></PageLayout>}
  </StoryRuntime>,
} satisfies Meta<typeof ManagePage>
export default meta
type Story = StoryObj<typeof meta>

export const LockedOnSave: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.edit)
    await expectHeading(canvas, copy.dateAxis + copy.vertical)
    await expectHeading(canvas, copy.timesAxis + copy.horizontal)
    const state = loaded.state as Fixture
    state.scenario.seed(state.schedule, [state.response])
    await verify(canvas)
    await userEvent.click(button(canvas, copy.save))
    await expect(await canvas.findByText(copy.becameLocked)).toBeVisible()
    await expect(canvas.getByRole("switch", { name: "Guest" })).toBeChecked()
  },
}
export const VersionConflict: Story = {
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, copy.edit)
    const state = loaded.state as Fixture
    state.scenario.seed(await createSchedule(state.organizer, { ...state.form, title: "Another tab" }, 2))
    await verify(canvas)
    await userEvent.click(button(canvas, copy.save))
    await expect(await canvas.findByText(copy.externalEdit)).toBeVisible()
    await userEvent.click(button(canvas, copy.reloadLatest))
    assertNoOverflow(canvasElement)
    await userEvent.click(button(within(canvas.getByRole("dialog")), copy.latest))
    await expectHeading(canvas, "Another tab")
  },
}
export const RestoreKey: Story = {
  loaders: [async () => {
    const state = await fixture()
    state.scenario.navigation.assign(state.admin.split("#")[0])
    return { state }
  }],
  play: async ({ canvasElement, loaded }) => {
    const canvas = bindCanvas(canvasElement)
    await expectHeading(canvas, errors.M1[0])
    await userEvent.type(canvas.getByRole("textbox", { name: copy.url }), (loaded.state as Fixture).admin)
    await userEvent.click(button(canvas, copy.restore))
    await expectHeading(canvas, copy.edit)
  },
}
export const AllDayResults: Story = {
  loaders: [async () => {
    const state = await fixture({ answered: true, form: { ...definition, mode: "allday", times: [], disabledIndexes: [], dates: ["2030-08-01", "2030-09-01"] } })
    state.scenario.navigation.assign(state.admin)
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    const month = within(await canvas.findByRole("region", { name: "2030年9月" }, { timeout: 5000 }))
    for (const { label } of [urlCopy.answer, urlCopy.admin]) {
      const card = within(canvas.getByRole("region", { name: label }))
      await expect(card.queryByText("説明")).not.toBeInTheDocument()
    }
    await userEvent.click(button(month, /参加可 0\s*人、調整可能 0\s*人。詳細を開く$/))
    await expect(within(canvas.getByRole("dialog")).getByText("Guest")).toBeVisible()
  },
}
export const ExcludedResponses: Story = {
  loaders: [async () => {
    const state = await fixture()
    state.scenario.seed(state.schedule, [{ ...state.response, signature: "A".repeat(state.response.signature.length) }])
    state.scenario.navigation.assign(state.admin)
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(copy.noDisplay)).toBeVisible()
    await expect(canvas.queryByRole("switch", { name: "Guest" })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByText(copy.exclusionDetail))
  },
}
export const StorageUnavailable: Story = {
  loaders: [async () => {
    const state = await fixture()
    state.scenario.rejectWrite = () => true
    state.scenario.navigation.assign(state.admin)
    return { state }
  }],
  play: async ({ canvasElement }) => {
    const canvas = bindCanvas(canvasElement)
    await expect(await canvas.findByText(copy.storage)).toBeVisible()
    await expect(canvasElement.querySelector("[data-slot=key-card]:not([data-compact])")).toBeVisible()
  },
}

function errorStory(error: keyof typeof errors, setup: (state: Fixture) => void): Story {
  return {
    loaders: [async () => {
      const state = await fixture()
      state.scenario.navigation.assign(state.admin)
      setup(state)
      return { state }
    }],
    play: async ({ canvasElement }) => expectHeading(bindCanvas(canvasElement), errors[error][0]),
  }
}
export const WrongKey = errorStory("M2", ({ scenario, admin }) => scenario.navigation.assign(admin.split("#")[0] + "#" + encodeBase64url(randomSeed())))
export const Unauthorized = errorStory("M3", ({ scenario }) => scenario.fail("M1", "auth_invalid"))
export const Missing = errorStory("M4", ({ scenario }) => scenario.fail("M1", "not_found"))
export const Offline = errorStory("M5", ({ scenario }) => scenario.fail("M1", "offline"))
