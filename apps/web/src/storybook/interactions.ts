import { expect, userEvent, within } from "storybook/test"
import { calendar, copy, monthLabel, urlCopy } from "../copy"
import { candidateLabel } from "../schedule/grid"
import { verifyLabel } from "./runtime"

export const bindCanvas = (element: HTMLElement) => within(element)
export type Canvas = ReturnType<typeof bindCanvas>
export const button = (canvas: Canvas, name: string | RegExp) => canvas.getByRole("button", { name })
export const verify = async (canvas: Canvas) => userEvent.click(await canvas.findByRole("button", { name: verifyLabel }))
export async function expectHeading(canvas: Canvas, name: string) {
  await expect(await canvas.findByRole("heading", { name }, { timeout: 5000 })).toBeVisible()
}
export async function showMonth(canvas: Canvas, year: number, month: number) {
  const name = monthLabel(year, month)
  const existing = canvas.queryByRole("region", { name })
  if (existing) return within(existing)
  const controls = within(canvas.getByRole("group", { name: calendar.addMonth }))
  await userEvent.selectOptions(controls.getByRole("combobox", { name: calendar.year }), String(year))
  await userEvent.selectOptions(controls.getByRole("combobox", { name: calendar.monthSelect }), String(month))
  await userEvent.click(button(controls, copy.add))
  return within(canvas.getByRole("region", { name }))
}

export async function selectDate(canvas: Canvas, date: string) {
  const [year, month] = date.split("-").map(Number)
  await userEvent.click(button(await showMonth(canvas, year, month), candidateLabel(date)))
}
export async function urlFromCard(canvas: Canvas, kind: keyof typeof urlCopy) {
  const card = canvas.getByRole("region", { name: urlCopy[kind].label })
  const reveal = within(card).queryByRole("button", { name: copy.reveal })
  if (reveal) await userEvent.click(reveal)
  const value = card.querySelector("code")?.textContent
  if (!value) throw new Error("Missing URL")
  return value
}
