import { expect, fireEvent, userEvent, within } from "storybook/test"
import { calendar, copy, urlCopy } from "../copy"
import { verifyLabel } from "./runtime"

export const bindCanvas = (element: HTMLElement) => within(element)
export type Canvas = ReturnType<typeof bindCanvas>
export const button = (canvas: Canvas, name: string | RegExp) => canvas.getByRole("button", { name })
export const verify = async (canvas: Canvas) => userEvent.click(await canvas.findByRole("button", { name: verifyLabel }))
export async function expectHeading(canvas: Canvas, name: string) {
  await expect(await canvas.findByRole("heading", { name }, { timeout: 5000 })).toBeVisible()
}
export async function fillDate(canvas: Canvas, date: string) {
  await fireEvent.change(canvas.getByLabelText(copy.dateAxis, { exact: true }), { target: { value: date } })
  await userEvent.click(button(canvas, calendar.addDate))
}
export async function urlFromCard(canvas: Canvas, kind: keyof typeof urlCopy) {
  const card = canvas.getByRole("region", { name: urlCopy[kind].label })
  const reveal = within(card).queryByRole("button", { name: copy.reveal })
  if (reveal) await userEvent.click(reveal)
  const value = card.querySelector("code")?.textContent
  if (!value) throw new Error("Missing URL")
  return value
}
