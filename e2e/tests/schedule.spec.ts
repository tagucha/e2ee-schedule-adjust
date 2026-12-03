import { readdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { expect, test } from "@playwright/test"
import type { Locator, Page, Request } from "@playwright/test"
import { createSchedule, decodeSeed, deriveSharedJoinToken, deriveSharedEditToken, deriveSharedDeleteToken, decodeBase64url, deriveOrganizer, encodeBase64url, encrypt, hybridSign, pad, randomSeed, responseAad, responseMessage, utf8 } from "@sa/crypto"
import { MAX_RESPONSES, RESPONSE_PADDED_BYTES } from "@sa/shared"
import type { ResponseRecord } from "@sa/shared"
import { definition, fixture, proof, responseFixture, root, signed } from "../fixtures/schedules"

const title = "UI-only title"
const answerName = "Example"
const apiPattern = "**/api/schedules"
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true })
const heading = (page: Page, name: string) => page.getByRole("heading", { name, exact: true })

test.describe("touch calendar", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } })

  test("tapping adjacent dates toggles each tapped date", async ({ page }) => {
    await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.abort())
    await page.goto("/")
    const dates = page.getByRole("region", { name: /^\d+年\d+月$/ }).getByRole("button")
    const firstDate = dates.nth(0)
    const secondDate = dates.nth(1)

    await expect(firstDate).toHaveCSS("touch-action", "manipulation")
    await expect(firstDate).toHaveCSS("user-select", "none")
    await firstDate.tap()
    await secondDate.tap()
    await expect(firstDate).toHaveAttribute("aria-pressed", "true")
    await expect(secondDate).toHaveAttribute("aria-pressed", "true")
    await firstDate.tap()
    await expect(firstDate).toHaveAttribute("aria-pressed", "false")
    await expect(secondDate).toHaveAttribute("aria-pressed", "true")
  })
})

async function fillCreate(page: Page, mode: "allday" | "date" = "allday") {
  await page.goto("/")
  const field = page.getByRole("textbox", { name: "タイトル" })
  await expect(field).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
  await field.fill(title)
  if (mode === "allday") await page.getByRole("radio", { name: "日付だけ" }).check()
  await page.getByRole("region", { name: /^\d+年\d+月$/ }).getByRole("button").first().click()
  await verify(page)
  if (mode === "date") {
    await expect(button(page, "作成する")).toBeDisabled()
    await expect(page.getByRole("button", { name: /\d{2}:\d{2}–\d{2}:\d{2} 取り除く$/ })).toHaveCount(0)
    await button(page, "時間帯を追加").click()
  }
}
async function verify(scope: Page | Locator) {
  await expect(scope.getByRole("group", { name: "送信前の確認" }).locator('input[name="cf-turnstile-response"]')).toHaveValue(proof, { timeout: 20_000 })
}
async function fillAnswer(page: Page, answer: string) {
  await page.goto(answer)
  const field = page.getByRole("textbox", { name: "名前" })
  await expect(field).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
  await field.fill(answerName)
  await page.getByRole("button", { name: /不可$/ }).first().click()
  await verify(page)
}
async function answerSchedule(page: Page, answer: string) {
  await fillAnswer(page, answer)
  await button(page, "回答を送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
  const responseCard = card(page, "回答編集用URL")
  await expect(responseCard).toBeVisible()
  await expect(responseCard.locator("p")).toHaveCount(0)
}

function card(page: Page, label: string) {
  return page.getByRole("region", { name: label, exact: true })
}
async function revealedUrl(page: Page, label: string) {
  const section = card(page, label)
  const show = section.getByRole("button", { name: "表示", exact: true })
  if (await show.count()) await show.click()
  const url = await section.locator("code").innerText()
  expect(new URL(url).hash.length).toBeGreaterThan(40)
  return url
}
function corrupt(text: string) {
  const bytes = decodeBase64url(text)
  bytes[0] ^= 1
  return encodeBase64url(bytes)
}

function readD1Rows(shared = false) {
  const state = process.env.SA_E2E_D1_STATE
  if (!state) throw new Error("Missing E2E D1 persistence directory")
  for (const file of readdirSync(state, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".sqlite")) continue
    const db = new DatabaseSync(join(state, file), { readOnly: true })
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schedules'").get()) continue
      return shared
        ? { schedules: db.prepare("SELECT * FROM shared_schedules").all(), responses: db.prepare("SELECT * FROM shared_responses").all() }
        : { schedules: db.prepare("SELECT * FROM schedules").all(), responses: db.prepare("SELECT * FROM responses").all() }
    } finally {
      db.close()
    }
  }
  throw new Error("E2E D1 database was not found")
}

test("E1 W1, W4, W2 and W3 keep plaintext and keys out of HTTP and D1", async ({ page, browser }) => {
  const markerTitle = "E1 private original title"
  const updatedTitle = "E1 private edited title"
  const markerName = "E1private"
  const updatedName = "E1Changed"
  const secondName = "E1alt"
  const requests: { request: Request; headers: Promise<Record<string, string>> }[] = []
  const capture = (request: Request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) requests.push({ request, headers: request.allHeaders() })
  }
  page.on("request", capture)

  await fillCreate(page, "date")
  await page.getByRole("textbox", { name: "タイトル" }).fill(markerTitle)
  await button(page, "作成する").click()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()
  const answer = await revealedUrl(page, "回答用URL")
  const admin = await revealedUrl(page, "管理用URL")
  const { pathname, hash } = new URL(admin)
  const id = pathname.split("/")[1]
  await button(page, "管理ページを開く").click()
  await expect(page).toHaveURL(new URL(pathname, admin).href)
  await expect(page).toHaveTitle("管理 | 日程調整")
  const editTitle = page.getByRole("textbox", { name: "タイトル" })
  await expect(editTitle).toHaveValue(markerTitle)
  await editTitle.fill(updatedTitle)
  await verify(page)
  await button(page, "変更を保存").click()
  await expect(page.getByText("変更を保存しました")).toBeVisible()

  const other = await browser.newPage()
  other.on("request", capture)
  const responseSeeds: string[] = []
  try {
    await fillAnswer(other, answer)
    await expect(other).toHaveTitle("回答 | 日程調整")
    await other.getByRole("textbox", { name: "名前" }).fill(markerName)
    await button(other, "回答を送信").click()
    await expect(heading(other, "回答を送信しました")).toBeVisible()
    const edit = await revealedUrl(other, "回答編集用URL")
    responseSeeds.push(new URL(edit).hash.split(".")[1])
    await other.goto(edit)
    await expect(other.getByRole("textbox", { name: "名前" })).toHaveValue(markerName)
    await other.getByRole("textbox", { name: "名前" }).fill(updatedName)
    await verify(other)
    await button(other, "回答を更新").click()
    await expect(heading(other, "回答を更新しました")).toBeVisible()

    await fillAnswer(other, answer)
    await other.getByRole("textbox", { name: "名前" }).fill(secondName)
    await button(other, "回答を送信").click()
    await expect(heading(other, "回答を送信しました")).toBeVisible()
    responseSeeds.push(new URL(await revealedUrl(other, "回答編集用URL")).hash.split(".")[1])
    await Promise.all(requests.map(entry => entry.headers))
  } finally {
    await other.close()
  }
  await page.reload()
  await expect(page.getByRole("switch", { name: updatedName })).toBeChecked()
  await expect(page.getByRole("switch", { name: secondName })).toBeChecked()

  const secrets = [hash.slice(1), new URL(answer).hash.slice(1), ...responseSeeds]
  expect(secrets.every(secret => secret?.length === 43)).toBe(true)
  const privateValues = [markerTitle, updatedTitle, markerName, updatedName, secondName,
    "masterSeed", "formKey", "responseSeed", ...secrets]
  const assertPrivate = (value: string, location: string) => {
    expect(privateValues.some(secret => value.includes(secret)), location).toBe(false)
  }
  const writes = requests.map(entry => entry.request).filter(request => request.method() !== "GET")
  expect(writes.map(request => [request.method(), new URL(request.url()).pathname])).toEqual([
    ["POST", root], ["PATCH", `${root}/${id}/manage`], ["POST", `${root}/${id}/responses`],
    ["PUT", expect.stringMatching(new RegExp(`^${root}/${id}/responses/[A-Za-z0-9_-]{43}$`))],
    ["POST", `${root}/${id}/responses`],
  ])
  expect(Object.keys(writes[1].postDataJSON() as Record<string, unknown>).sort()).toEqual(["form", "turnstileToken"])
  for (const { request, headers: capturedHeaders } of requests) {
    const headers = await capturedHeaders
    expect(Object.keys(headers)).not.toContain("referer")
    for (const value of [request.url(), ...Object.values(headers), request.postData() ?? ""]) {
      expect(value.includes("#")).toBe(false)
      assertPrivate(value, request.method())
    }
  }

  const { schedules, responses } = readD1Rows()
  expect(schedules.filter(row => row.id === id)).toHaveLength(1)
  expect(responses.filter(row => row.schedule_id === id)).toHaveLength(2)
  for (const row of [...schedules, ...responses]) assertPrivate(JSON.stringify(row), "D1 row")
  expect(new Set(responses.map(row => decodeBase64url(String(row.ciphertext)).length))).toEqual(new Set([4112]))
})

test("shared results lifecycle keeps plaintext and keys out of HTTP and D1", async ({ page, browser }) => {
  const markerTitle = "Shared private event"
  const markerName = "SharedName"
  const markerUpdated = "SharedEdit"
  const requests: Request[] = []
  const capture = (request: Request) => {
    if (new URL(request.url()).pathname.startsWith("/api/shared")) requests.push(request)
  }
  page.on("request", capture)
  await fillCreate(page)
  await page.getByRole("textbox", { name: "タイトル" }).fill(markerTitle)
  await page.getByRole("radio", { name: "URLを知る全員" }).check()
  await expect(page.getByText("作成後は日程を編集できません。")).toBeVisible()
  await button(page, "作成する").click()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()
  const share = await revealedUrl(page, "共有用URL")
  const admin = await revealedUrl(page, "削除用URL")
  const id = new URL(share).pathname.split("/")[1]
  await button(page, "結果ページを開く").click()
  await expect(page).toHaveURL(new URL(`/${id}/shared-admin`, admin).href)
  await expect(page).toHaveTitle("管理 | 日程調整")
  await expect(page.getByText("回答はまだありません。")).toBeVisible()
  await button(page, "回答する").click()
  await expect(page).toHaveTitle("回答 | 日程調整")
  await page.getByRole("textbox", { name: "名前" }).fill(markerName)
  await verify(page)
  await button(page, "回答を送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
  const edit = await revealedUrl(page, "回答編集用URL")
  const shareKey = new URL(share).hash.slice(1)
  const adminSeed = new URL(admin).hash.slice(1)
  const [editShare, editSeed] = new URL(edit).hash.slice(1).split(".")
  expect(editShare).toBe(shareKey)
  expect(edit.includes(adminSeed)).toBe(false)
  await button(page, "結果に戻る").click()
  await expect(page.getByRole("switch", { name: /SharedName.*あなた/ })).toBeChecked()

  const other = await browser.newPage()
  other.on("request", capture)
  try {
    await other.goto(share)
    await expect(other).toHaveTitle("結果 | 日程調整")
    await expect(other.getByRole("switch", { name: markerName, exact: true })).toBeChecked()
    await expect(button(other, "回答を編集")).toHaveCount(0)
    await expect(button(other, "日程を削除")).toHaveCount(0)
    await other.goto(edit)
    await expect(other.getByRole("textbox", { name: "名前" })).toHaveValue(markerName)
    await expect.poll(() => new URL(other.url()).hash).toBe("")
    await other.getByRole("textbox", { name: "名前" }).fill(markerUpdated)
    await verify(other)
    await button(other, "回答を更新").click()
    await expect(heading(other, "回答を更新しました")).toBeVisible()
    const { schedules, responses } = readD1Rows(true)
    const rows = [...schedules.filter(row => row.id === id), ...responses.filter(row => row.schedule_id === id)]
    expect(rows).toHaveLength(2)
    const bearerTokens = await Promise.all([
      deriveSharedJoinToken(decodeSeed(shareKey)), deriveSharedDeleteToken(decodeSeed(adminSeed)), deriveSharedEditToken(decodeSeed(editSeed)),
    ]).then(tokens => tokens.map(encodeBase64url))
    const privateValues = [markerTitle, markerName, markerUpdated, adminSeed, shareKey, editSeed]
    expect([...privateValues, ...bearerTokens].some(value => JSON.stringify(rows).includes(value))).toBe(false)

    await other.goto(admin)
    await expect(other.getByRole("switch", { name: /SharedEdit.*あなた/ })).toBeChecked()
    await button(other, "日程を削除").click()
    const dialog = other.getByRole("dialog", { name: "日程調整を削除しますか？" })
    await verify(dialog)
    await dialog.getByRole("button", { name: "削除する", exact: true }).click()
    await expect(other).toHaveURL(new URL("/", admin).href)
    const missing = other.waitForResponse(response => new URL(response.url()).pathname === `/api/shared/${id}`)
    await other.goto(share)
    expect((await missing).status()).toBe(404)
    await expect(heading(other, "この日程は見つかりません")).toBeVisible()
    for (const request of requests) {
      const headers = await request.allHeaders()
      const transport = JSON.stringify([request.url(), headers, request.postData()])
      expect(headers).not.toHaveProperty("referer")
      expect(privateValues.some(value => transport.includes(value))).toBe(false)
    }
    const deleted = readD1Rows(true)
    expect(deleted.schedules.some(row => row.id === id)).toBe(false)
    expect(deleted.responses.some(row => row.schedule_id === id)).toBe(false)
  } finally {
    await other.close()
  }
})

test("E2 reopen the response URL and update", async ({ page, request }) => {
  const f = await fixture(request)
  await answerSchedule(page, f.answer)
  const url = await revealedUrl(page, "回答編集用URL")
  await page.goto(url)
  await expect(page.getByRole("textbox", { name: "名前" })).toHaveValue(answerName)
  await expect(page.getByRole("button", { name: /参加可$/ })).toBeVisible()
  await page.getByRole("textbox", { name: "名前" }).fill("Edited")
  await verify(page)
  await button(page, "回答を更新").click()
  await expect(heading(page, "回答を更新しました")).toBeVisible()
})

test("E3 organizer edits candidates before receiving answers", async ({ page, request }) => {
  const f = await fixture(request)
  await page.goto(f.admin)
  await expect(page.getByRole("textbox", { name: "タイトル" })).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
  await button(page, "12月2日（水）").click()
  await verify(page)
  await button(page, "変更を保存").click()
  await expect(page.getByText("変更を保存しました")).toBeVisible()
  await page.goto(f.answer)
  await expect(page.getByRole("button", { name: /12月2日.*不可/ })).toBeVisible()
})

test("removing a saved month preserves the disabled slot for the remaining date", async ({ page, request }) => {
  const f = await fixture(request, {
    ...definition, mode: "date", dates: ["2000-01-01", "2000-02-01", "2000-02-02"],
    times: [{ startMinutes: 540, endMinutes: 600 }], disabledIndexes: [1],
  })
  await page.goto(f.admin)
  await expect(heading(page, "日付（縦）")).toBeVisible()
  await button(page, "2000年1月を削除").click()
  await expect(page.getByRole("region", { name: "2000年1月" })).toHaveCount(0)
  await expect(page.getByText("選択中: 2 / 31日")).toBeVisible()
  const disabled = button(page, "2月1日（火） 09:00–10:00")
  await expect(disabled).toHaveAttribute("aria-pressed", "false")
  await verify(page)
  await button(page, "変更を保存").click()
  await expect(page.getByText("変更を保存しました")).toBeVisible()
  await page.reload()
  await expect(page.getByRole("region", { name: "2000年1月" })).toHaveCount(0)
  await expect(disabled).toHaveAttribute("aria-pressed", "false")
  await expect(button(page, "2月2日（水） 09:00–10:00")).toHaveAttribute("aria-pressed", "true")
})

test("E4 an answer locks an already-open editor", async ({ page, browser, request }) => {
  const f = await fixture(request)
  await page.goto(f.admin)
  await expect(heading(page, "日程を編集")).toBeVisible()
  const other = await browser.newPage({ baseURL: "http://localhost:8790" })
  try { await answerSchedule(other, f.answer) } finally { await other.close() }
  await verify(page)
  await button(page, "変更を保存").click()
  await expect(page.getByText(/保存している間に回答が届いた/)).toBeVisible()
  await expect(page.getByRole("heading", { name: /集計結果/ })).toBeVisible()
})

test("E5 W2 carries forward answers by candidate value", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  const { form } = await createSchedule(f.organizer, { ...definition, dates: ["2026-12-01", "2026-12-02"] }, 2)
  expect((await signed(request, "PATCH", f.path + "/manage", { form, turnstileToken: proof }, f.organizer.signingKey)).status()).toBe(200)
  await button(page, "回答を送信").click()
  await expect(page.getByText(/回答している間に、主催者が日程を変更しました/)).toBeVisible()
  await expect(page.getByRole("textbox", { name: "名前" })).toHaveValue(answerName)
  await expect(page.getByRole("button", { name: /12月1日.*参加可/ })).toBeVisible()
  await expect(page.getByRole("button", { name: /12月2日.*不可.*新しい候補/ })).toBeVisible()
  await verify(page)
  await button(page, "回答を送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
})

test("E6 reload confirms W1 after losing its successful reply", async ({ page }) => {
  await fillCreate(page)
  await page.route(apiPattern, async route => {
    expect((await route.fetch()).status()).toBe(201)
    await route.abort()
  }, { times: 1 })
  await button(page, "作成する").click()
  await expect(page.getByText("送信結果を確認できませんでした")).toBeVisible()
  await page.reload()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
})

test("E7 reload restores an unsent W2 and resends its envelope", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  const url = "**" + f.path + "/responses"
  await page.route(url, route => route.abort(), { times: 1 })
  await button(page, "回答を送信").click()
  await expect(page.getByText("送信結果を確認できませんでした")).toBeVisible()
  await page.reload()
  await expect(page.getByText(/前回の回答は送信できていません/)).toBeVisible()
  await verify(page)
  await button(page, "同じ内容で再送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
})

test("E8 storage failure requires saving the URL before sending", async ({ page, request }) => {
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("Storage unavailable") } })
  await fillCreate(page)
  let writes = 0
  page.on("request", req => { if (req.url().endsWith(root) && req.method() === "POST") writes++ })
  await button(page, "作成する").click()
  await expect(page.getByText(/送信前に、このURLを保存してください/)).toBeVisible()
  await expect(button(page, "作成する")).toBeDisabled()
  expect(writes).toBe(0)
  await page.getByRole("checkbox", { name: "このURLを保存しました" }).check()
  await verify(page)
  await button(page, "作成する").click()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()

  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  await button(page, "回答を送信").click()
  await expect(page.getByText(/送信前に、このURLを保存してください/)).toBeVisible()
  await page.getByRole("checkbox", { name: "このURLを保存しました" }).check()
  await verify(page)
  await button(page, "回答を送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
})

test("E9 successful W1 keeps pending until key backup is confirmed", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, "setItem")?.value as typeof Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("sa:master:")) throw new Error("Storage unavailable")
      original.call(this, key, value)
    }
  })
  await fillCreate(page)
  await button(page, "作成する").click()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem("sa:pending-create") !== null)).toBe(true)
  const confirmation = page.getByRole("checkbox", { name: "このURLを保存しました" })
  await confirmation.focus()
  await page.keyboard.press("Space")
  await expect(confirmation).toBeChecked()
  await expect(confirmation).toBeDisabled()
  await expect(page.getByText("保存を確認しました。")).toBeVisible()
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("sa:pending-create") === null)).toBe(true)
  await button(page, "管理ページを開く").click()
  await expect(page.getByRole("textbox", { name: "タイトル" })).toHaveValue(title)
})

test("a revealed management URL remasks after inactivity or when the page becomes hidden", async ({ page }) => {
  await fillCreate(page)
  await button(page, "作成する").click()
  await expect(heading(page, "日程調整を作成しました")).toBeVisible()
  await page.clock.install()
  const admin = card(page, "管理用URL")
  const shared = card(page, "回答用URL").locator("code")
  const fullSharedUrl = await shared.innerText()
  const reveal = admin.getByRole("button", { name: "表示", exact: true })
  const adminUrl = admin.locator("code")
  await reveal.click()
  await expect(adminUrl).not.toContainText("••••")
  const hide = admin.getByRole("button", { name: "隠す", exact: true })
  await expect(hide).toBeFocused()
  await page.clock.fastForward(45_000)
  await hide.press("Shift")
  await page.clock.fastForward(45_000)
  await expect(adminUrl).not.toContainText("••••")
  await page.clock.fastForward(15_000)
  await expect(adminUrl).toContainText("••••")
  await expect(reveal).toBeFocused()

  await reveal.click()
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true })
    document.dispatchEvent(new Event("visibilitychange"))
  })
  await expect(adminUrl).toContainText("••••")
  await expect(shared).toHaveText(fullSharedUrl)
})

for (const trigger of ["inactivity", "visibility change"] as const) {
  test(`remasking after copy failure preserves editor focus on ${trigger}`, async ({ page, request }) => {
    const f = await fixture(request)
    if (trigger === "inactivity") {
      // This test never submits the form. Keep Turnstile timers out of the fake clock.
      await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", route => route.abort())
    }
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: () => Promise.reject(new Error("Clipboard unavailable")) },
      })
    })
    await page.goto(f.admin)
    const admin = card(page, "管理用URL")
    if (trigger === "inactivity") await page.clock.install()
    await admin.getByRole("button", { name: "管理用URLをコピー" }).click()
    const reveal = admin.getByRole("button", { name: "表示", exact: true })
    await reveal.click()
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(await admin.locator("code").textContent())

    const title = page.getByRole("textbox", { name: "タイトル" })
    await title.fill("編集中")
    await expect(title).toBeFocused()
    if (trigger === "inactivity") {
      await page.clock.fastForward(60_000)
    } else {
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true })
        document.dispatchEvent(new Event("visibilitychange"))
      })
    }
    await expect(admin.getByRole("button", { name: "隠す", exact: true })).toHaveCount(0)
    await expect(title).toBeFocused()
  })
}

test("E10 a share URL opens a new response and clears completion state", async ({ page, request }) => {
  const f = await fixture(request)
  await answerSchedule(page, f.answer)
  await page.reload()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
  await page.goto(f.answer)
  await expect(page.getByRole("textbox", { name: "名前" })).toHaveValue("")
  expect(await page.evaluate(id => ["response", "answered"].every(kind => sessionStorage.getItem(`sa:${kind}:${id}`) === null), f.id)).toBe(true)
})

test("E11 a wrong candidate never replaces a verified form key", async ({ page, request }) => {
  const f = await fixture(request)
  await page.goto(f.answer)
  await expect(heading(page, definition.title)).toBeVisible()
  await page.goto(f.answer.split("#")[0] + "#" + encodeBase64url(randomSeed()))
  await expect(heading(page, "このURLでは日程を開けません")).toBeVisible()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:form:" + id), f.id)).toBe(f.answer.split("#")[1])
  await button(page, "このタブで前に開いた鍵で開く").click()
  await expect(heading(page, definition.title)).toBeVisible()
})

test("E12 rejects key, signature and authenticated ciphertext tampering", async ({ page, request }) => {
  const f = await fixture(request)
  const alternate = await deriveOrganizer(randomSeed())
  const altered = { ...f.schedule.form, ciphertext: corrupt(f.schedule.form.ciphertext) }
  const { formMessage } = await import("@sa/crypto")
  const samples = [
    { record: { ...f.schedule, organizerPublicKey: alternate.publicKey }, code: "SCHEDULE_KEY_MISMATCH" },
    { record: { ...f.schedule, form: { ...f.schedule.form, signature: "invalid" } }, code: "SCHEDULE_ENVELOPE_INVALID" },
    { record: { ...f.schedule, form: { ...f.schedule.form, signature: corrupt(f.schedule.form.signature) } }, code: "SCHEDULE_SIGNATURE_INVALID" },
    { record: { ...f.schedule, form: { ...altered, signature: encodeBase64url(hybridSign("form", formMessage(f.id, f.schedule.joinVerifier, altered), f.organizer.signingKey)) } } },
  ]
  for (const sample of samples) {
    await page.route("**" + f.path, route => route.fulfill({ json: sample.record }), { times: 1 })
    await page.goto(f.answer)
    await expect(heading(page, sample.code ? "安全性を確認できないため、表示を中止しました" : "このURLでは日程を開けません")).toBeVisible()
    await expect(heading(page, definition.title)).toHaveCount(0)
    if (sample.code) {
      await page.getByText("技術的な詳細", { exact: true }).click()
      await expect(page.getByText(new RegExp(sample.code))).toBeVisible()
    }
  }
  const other = await createSchedule(alternate, definition, 1)
  await page.route("**" + f.path + "/manage", route => route.fulfill({ json: { schedule: other, responses: [] } }), { times: 1 })
  await page.goto(f.admin)
  await expect(heading(page, "安全性を確認できないため、表示を中止しました")).toBeVisible()
  await expect(heading(page, definition.title)).toHaveCount(0)
})

test("E13 authenticates responses individually and counts exclusion reasons", async ({ page, request }) => {
  const f = await fixture(request)
  const payloads = await Promise.all(["Visible", "Invalid", "Invalid", "Invalid"].map(name => responseFixture(f, name)))
  const path = f.path + "/responses"
  const resign = (record: ResponseRecord, key: typeof f.organizer.signingKey) => ({
    ...record, signature: encodeBase64url(hybridSign("response", responseMessage(f.id, record), key)),
  })
  const [valid, badWrap, badSignature, badSchema] = payloads
  badWrap.response = resign({ ...badWrap.response, wrappedKey: corrupt(badWrap.response.wrappedKey) }, badWrap.respondent.signingKey)
  badSignature.response.signature = corrupt(badSignature.response.signature)
  const invalidPlaintext = utf8(JSON.stringify({ name: "12345678901", answers: "y" }))
  const encrypted = await encrypt(badSchema.respondent.responseKey, pad(invalidPlaintext, RESPONSE_PADDED_BYTES), responseAad(f.id, badSchema.response.responseId, 1))
  badSchema.response = resign({ ...badSchema.response, ...encrypted }, badSchema.respondent.signingKey)
  for (const { respondent, response } of payloads) {
    expect((await signed(request, "POST", path, { response, joinToken: f.joinToken, turnstileToken: proof }, respondent.signingKey)).status()).toBe(201)
  }
  await page.goto(f.admin)
  await expect(page.getByText("確認できなかった回答が 3 件あります")).toBeVisible()
  await page.getByText("詳しく", { exact: true }).click()
  for (const label of ["署名 1", "暗号の解除 1", "形式 1"]) await expect(page.getByText(label, { exact: true })).toBeVisible()
  await expect(page.getByRole("switch", { name: "Visible" })).toBeChecked()
  await expect(page.getByRole("switch", { name: "Invalid" })).toHaveCount(0)
  await page.route("**" + f.path + "/manage", async route => {
    const upstream = await route.fetch()
    const body = await upstream.json() as { responses: ResponseRecord[] }
    body.responses.push({ ...valid.response, responseId: encodeBase64url(randomSeed()) })
    await route.fulfill({ response: upstream, json: body })
  }, { times: 1 })
  await page.reload()
  await page.getByText("詳しく", { exact: true }).click()
  await expect(page.getByText("回答者の確認 1")).toBeVisible()
  await page.route("**" + f.path + "/manage", route => route.fulfill({
    json: { schedule: f.schedule, responses: Array<ResponseRecord>(MAX_RESPONSES + 1).fill(valid.response) },
  }), { times: 1 })
  await page.reload()
  await expect(heading(page, "安全性を確認できないため、表示を中止しました")).toBeVisible()
  await expect(page.getByRole("switch", { name: "Visible" })).toHaveCount(0)
})

test("E14 accepts only this schedule's management URL when restoring a key", async ({ page, request }) => {
  const f = await fixture(request)
  await page.goto(f.admin.split("#")[0])
  const field = page.getByRole("textbox", { name: "管理用URL" })
  await field.fill(new URL(f.answer, page.url()).href)
  await button(page, "開く").click()
  await expect(page.getByRole("alert")).toContainText("管理用URL")
  await field.fill(new URL(f.admin, page.url()).href)
  await button(page, "開く").click()
  await expect(heading(page, definition.title)).toBeVisible()
})

test("E15 deletes the schedule, clears storage and closes the shared URL", async ({ page, request }) => {
  const f = await fixture(request)
  await answerSchedule(page, f.answer)
  await page.goto(f.admin)
  await button(page, "日程を削除").click()
  const dialog = page.getByRole("dialog", { name: "日程を削除" })
  await verify(dialog)
  await dialog.getByRole("button", { name: "日程を削除" }).click()
  await expect(page).toHaveURL(/localhost:8790\/$/)
  expect(await page.evaluate(id => Object.keys(sessionStorage).filter(key => key.includes(id)).length, f.id)).toBe(0)
  await page.goto(f.answer)
  await expect(heading(page, "この日程は見つかりません")).toBeVisible()
  await expect(page.locator("body")).toBeFocused()
})

test("E16 Turnstile refusal preserves the pending answer", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  await page.route("**" + f.path + "/responses", route => route.fulfill({
    status: 403, json: { error: { code: "turnstile_failed" } },
  }), { times: 1 })
  await button(page, "回答を送信").click()
  await expect(page.getByText(/送信前の確認の有効期限が切れました/)).toBeVisible()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id) !== null, f.id)).toBe(true)
  await verify(page)
  await button(page, "同じ内容で再送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id), f.id)).toBeNull()
})

test("E18 retries once using the server clock and the same Turnstile token", async ({ page, request }) => {
  const f = await fixture(request)
  await page.goto(f.admin)
  await expect(heading(page, "日程を編集")).toBeVisible()
  await verify(page)
  await page.clock.setFixedTime(new Date(Date.now() - 600_000))
  const statuses: number[] = []
  const bodies: (string | null)[] = []
  page.on("response", response => {
    if (response.request().method() === "PATCH") { statuses.push(response.status()); bodies.push(response.request().postData()) }
  })
  await button(page, "変更を保存").click()
  await expect(page.getByText("変更を保存しました")).toBeVisible()
  expect(statuses).toEqual([401, 200])
  expect(bodies[0]).toBe(bodies[1])
  const { turnstileToken } = JSON.parse(bodies[0] ?? "{}") as { turnstileToken: string }
  expect(turnstileToken).toBe(proof)
})

test("E19 the 201st response is blocked and the pending entry is discarded", async ({ page, request }) => {
  test.setTimeout(120_000)
  const f = await fixture(request)
  for (let offset = 0; offset < 200; offset += 10) {
    await Promise.all(Array.from({ length: 10 }, async () => {
      const { response, respondent } = await responseFixture(f)
      expect((await signed(request, "POST", f.path + "/responses", {
        response, joinToken: f.joinToken, turnstileToken: proof,
      }, respondent.signingKey)).status()).toBe(201)
    }))
  }
  await fillAnswer(page, f.answer)
  await button(page, "回答を送信").click()
  await expect(page.getByText(/回答数が上限/)).toBeVisible()
  await expect(button(page, "回答を送信")).toBeDisabled()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id) === null, f.id)).toBe(true)
})

test("E20 serves security headers on the HTML entry point", async ({ request }) => {
  const headers = (await request.get("/")).headers()
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'")
  expect(headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains")
  expect(headers["referrer-policy"]).toBe("no-referrer")
  expect(headers["x-content-type-options"]).toBe("nosniff")
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin")
  expect(headers["permissions-policy"]).toContain("camera=()")
})

test("E21 pre-DB rejection after an unknown W2 checks the original commit", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  const url = "**" + f.path + "/responses"
  await page.route(url, async route => { expect((await route.fetch()).status()).toBe(201); await route.abort() }, { times: 1 })
  await button(page, "回答を送信").click()
  await expect(page.getByText("送信結果を確認できませんでした")).toBeVisible()
  expect(await page.evaluate(id => JSON.parse(sessionStorage.getItem("sa:pending-answer:" + id) ?? "{}") as { outcomeUnknown?: boolean }, f.id)).toMatchObject({ outcomeUnknown: true })
  await page.route(url, route => route.fulfill({ status: 400, json: { error: { code: "invalid_request" } } }), { times: 1 })
  await verify(page)
  await button(page, "同じ内容で再送信").click()
  await expect(heading(page, "回答を送信しました")).toBeVisible()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id) === null, f.id)).toBe(true)
})

test("D-4 deletes an unknown pending response when the schedule is gone", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  await page.route("**" + f.path + "/responses", route => route.abort(), { times: 1 })
  await button(page, "回答を送信").click()
  await expect(page.getByText("送信結果を確認できませんでした")).toBeVisible()
  const deleted = await signed(request, "DELETE", f.path + "/manage", { turnstileToken: proof }, f.organizer.signingKey)
  expect(deleted.status()).toBe(200)
  await button(page, "結果を確認").click()
  await expect(heading(page, "この日程は見つかりません")).toBeVisible()
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id), f.id)).toBeNull()
})

test("W4 resends the exact envelope after losing the successful reply", async ({ page, request }) => {
  const f = await fixture(request)
  await page.goto(f.admin)
  await page.getByRole("textbox", { name: "タイトル" }).fill("Recovered update")
  await verify(page)
  let envelope: unknown
  await page.route("**" + f.path + "/manage", async route => {
    envelope = (route.request().postDataJSON() as { form: unknown }).form
    expect((await route.fetch()).status()).toBe(200)
    await route.abort()
  }, { times: 1 })
  await button(page, "変更を保存").click()
  await expect(page.getByText(/保存の応答が届きませんでした/)).toBeVisible()
  await verify(page)
  const resent = page.waitForRequest(req => req.method() === "PATCH")
  await button(page, "同じ内容でもう一度保存").click()
  expect(((await resent).postDataJSON() as { form: unknown }).form).toEqual(envelope)
  await expect(page.getByText("変更を保存しました")).toBeVisible()
})

test("W3 checks the schedule before offering a fresh response", async ({ page, request }) => {
  const f = await fixture(request)
  await answerSchedule(page, f.answer)
  await page.goto(await revealedUrl(page, "回答編集用URL"))
  const name = page.getByRole("textbox", { name: "名前" })
  await name.fill("Keep me")
  await verify(page)
  await page.route("**" + f.path + "/responses/*", route => route.fulfill({ status: 401, json: { error: { code: "auth_invalid" } } }), { times: 1 })
  await button(page, "回答を更新").click()
  await expect(heading(page, "この回答を更新できません")).toBeVisible()
  await button(page, "別の回答として新しく回答する").click()
  await expect(name).toHaveValue("Keep me")
  await expect(button(page, "回答を送信")).toBeVisible()
})

test("uses an actionable key card when verified keys cannot be saved", async ({ page, browser, request }) => {
  const f = await fixture(request)
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("Storage unavailable") } })
  await page.goto(f.answer)
  await expect(page.getByText(/鍵を一時保存できません/)).toBeVisible()
  await expect(card(page, "回答用URL").and(page.locator("[data-slot=key-card]:not([data-compact])"))).toBeVisible()
  await page.goto(f.admin)
  await expect(card(page, "管理用URL").and(page.locator("[data-slot=key-card]:not([data-compact])"))).toBeVisible()
  const other = await browser.newPage({ baseURL: "http://localhost:8790" })
  try {
    await answerSchedule(other, f.answer)
    await page.goto(await revealedUrl(other, "回答編集用URL"))
    await expect(card(page, "回答編集用URL").and(page.locator("[data-slot=key-card]:not([data-compact])"))).toBeVisible()
  } finally { await other.close() }
  await page.goto(f.admin)
  await expect(page.getByRole("heading", { name: /集計結果/ })).toBeVisible()
  await expect(card(page, "管理用URL").and(page.locator("[data-slot=key-card]:not([data-compact])"))).toBeVisible()
})

test("an unknown W2 rejected at the response limit keeps pending and alerts without retry", async ({ page, request }) => {
  const f = await fixture(request)
  await fillAnswer(page, f.answer)
  const url = "**" + f.path + "/responses"
  await page.route(url, route => route.abort(), { times: 1 })
  await button(page, "回答を送信").click()
  await expect(page.getByText("送信結果を確認できませんでした")).toBeVisible()
  await page.route(url, route => route.fulfill({ status: 409, json: { error: { code: "response_limit_reached" } } }), { times: 1 })
  await verify(page)
  await button(page, "同じ内容で再送信").click()
  await expect(page.getByRole("alert")).toContainText("回答数が上限")
  await expect(button(page, "同じ内容で再送信")).toHaveCount(0)
  expect(await page.evaluate(id => sessionStorage.getItem("sa:pending-answer:" + id) !== null, f.id)).toBe(true)
})

for (const width of [320, 1280]) {
  test(`reflows at ${width} CSS pixels through completion, editing, errors and dialogs`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 720 })
    const inViewport = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    }
    await fillCreate(page)
    await inViewport()
    await button(page, "作成する").click()
    await expect(heading(page, "日程調整を作成しました")).toBeVisible()
    await inViewport()
    const f = await fixture(request, { ...definition, mode: "date", times: [{ startMinutes: 540, endMinutes: 600 }] })
    await fillAnswer(page, f.answer)
    await inViewport()
    await page.getByRole("button", { name: /一括変更$/ }).first().click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await inViewport()
    await page.keyboard.press("Escape")
    await button(page, "回答を送信").click()
    await expect(heading(page, "回答を送信しました")).toBeVisible()
    await inViewport()
    await page.goto(await revealedUrl(page, "回答編集用URL"))
    await expect(heading(page, "回答を編集")).toBeVisible()
    await inViewport()
    await page.goto(f.admin)
    await expect(page.getByRole("heading", { name: /集計結果/ })).toBeVisible()
    await inViewport()
    await page.getByRole("button", { name: /参加可 1\s*人、調整可能 0\s*人。詳細を開く$/ }).click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await inViewport()
    await page.keyboard.press("Escape")
    const editable = await fixture(request)
    await page.goto(editable.admin)
    await expect(heading(page, "日程を編集")).toBeVisible()
    await inViewport()
    await button(page, "日程を削除").click()
    await expect(page.getByRole("dialog")).toBeVisible()
    await inViewport()
    await page.goto(editable.answer.split("#")[0])
    await expect(heading(page, "URLの一部が欠けています")).toBeVisible()
    await inViewport()
  })
}

test("mobile sheet and security label switch between 640px and 641px", async ({ page, request }) => {
  const f = await fixture(request)
  await page.setViewportSize({ width: 640, height: 800 })
  await page.goto(f.admin)
  const badge = page.getByRole("button", { name: /保護の仕組みの詳細/ })
  const label = badge.locator("[data-slot=security-label]")
  await expect(label).toBeHidden()
  await button(page, "日程を削除").click()
  const dialog = page.getByRole("dialog", { name: "日程を削除" })
  await expect(dialog).toBeVisible()
  await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(640)
  await expect.poll(() => dialog.evaluate(element => element.getBoundingClientRect().bottom)).toBe(800)

  await page.keyboard.press("Escape")
  await page.setViewportSize({ width: 641, height: 800 })
  await expect(label).toBeVisible()
  await button(page, "日程を削除").click()
  await expect(dialog).toBeVisible()
  const bounds = await dialog.boundingBox()
  expect(bounds?.width).toBeLessThan(641)
  expect(bounds?.y).toBeGreaterThan(0)
  expect(await dialog.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(800)
})
