import { expect, test } from "@playwright/test"

test("§6 / opens", async ({ page }) => {
  await page.goto("/")
  await expect(page.locator("main")).toBeVisible()
})
