import { afterEach, expect, test } from "vitest"
import { copy } from "../copy"
import { assertNoOverflow, assertNoOverlap } from "./layout"
import "../styles.css"

function mount(html: string) {
  const root = document.createElement("div")
  root.dataset.layoutTest = ""
  root.innerHTML = html
  document.body.append(root)
  return root
}

afterEach(() => document.querySelector("[data-layout-test]")?.remove())

test("detects overflow outside a nested scroll container", () => {
  const root = mount('<div style="width:100px"><div style="overflow-x:auto"><div style="width:160px">Scrollable content</div></div></div>')
  const region = root.firstElementChild?.firstElementChild as HTMLElement
  expect(() => assertNoOverflow(root)).not.toThrow()
  region.style.width = "160px"
  expect(() => assertNoOverflow(root)).toThrow(/exceeds parent/)
  region.style.width = ""
  region.style.overflowX = "visible"
  expect(() => assertNoOverflow(root)).toThrow(/exceeds its 100px box/)
})

test("detects cell overflow and overlapping elements", () => {
  const root = mount(`<div style="width:100px;overflow-x:auto">
    <style>.layout-pseudo[data-active]::after { content: ""; position: absolute; inset: 0 -4px 0 auto; width: 4px; }</style>
    <table style="width:160px;table-layout:fixed"><tbody><tr><td><button type="button">Cell</button></td><td>Next</td></tr></tbody></table>
    <div style="display:flex"><span class="layout-pseudo" style="position:relative">First</span><span>Second</span></div>
  </div>`)
  const button = root.querySelector("button")!
  const [pseudo, sibling] = root.querySelectorAll("span")
  button.style.minWidth = "100px"
  expect(() => assertNoOverflow(root)).toThrow(/button exceeds parent/)
  button.style.minWidth = ""
  button.style.height = "1px"
  button.style.minHeight = "0"
  button.style.overflow = "clip"
  expect(() => assertNoOverflow(root)).toThrow(/height|text exceeds parent/)
  button.removeAttribute("style")
  sibling.style.marginInlineStart = "-1px"
  expect(() => assertNoOverlap(root)).toThrow(/Layout overlap/)
  sibling.style.marginInlineStart = ""
  pseudo.dataset.active = ""
  expect(() => assertNoOverlap(root)).toThrow(/::after/)
})

test("detects missing Safari input width guards", () => {
  const root = mount(`<label>${copy.start}<input type="time"></label>`)
  expect(() => assertNoOverflow(root)).not.toThrow()
  root.querySelector("input")!.style.appearance = "auto"
  expect(() => assertNoOverflow(root)).toThrow(/input lacks intrinsic-width guards/)
})
