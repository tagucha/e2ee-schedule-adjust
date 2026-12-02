import { expect, test } from "vitest"
import { sharedFixture } from "../storybook/sharedFixture"
import { loadSharedBoard } from "./shared"

test.each([
  { admin: false, failure: "format", error: "A2" },
  { admin: false, failure: "auth", error: "A2" },
  { admin: false, failure: "board", error: "A3" },
  { admin: true, failure: "format", error: "SA2" },
  { admin: true, failure: "auth", error: "SA2" },
  { admin: true, failure: "board", error: "SA3" },
  { admin: true, failure: "offline", error: "A7" },
] as const)("shared board fragment after $failure (admin: $admin)", async ({ admin, failure, error }) => {
  const { scenario, id } = await sharedFixture({ admin })
  const { navigation, api } = scenario
  const vault = scenario.newVault()
  const scope = admin ? "shared-admin" : "shared"
  const previousKey = navigation.hash.slice(1)
  vault.save(scope, id, previousKey)
  if (failure === "auth") scenario.fail("SR1", "auth_invalid")
  if (failure === "board") scenario.fail("SR1", Response.json({ responses: [] }))
  if (failure === "offline") scenario.fail("SR1", "offline")
  const candidateHash = failure === "format" ? "#invalid" : navigation.hash
  navigation.assign(`${navigation.pathname}?source=test${candidateHash}`)

  expect(await loadSharedBoard(id, admin, false, { navigation, api, vault })).toEqual({ error })
  expect(navigation.hash).toBe(failure === "offline" ? candidateHash : "")
  expect(navigation.search).toBe("?source=test")
  expect(vault.get(scope, id)).toBe(previousKey)
})

test("a rejected board request leaves a newly entered fragment intact", async () => {
  const { scenario, id } = await sharedFixture()
  const { navigation, api } = scenario
  const vault = scenario.newVault()
  api.getSharedBoard = () => {
    navigation.assign(navigation.pathname + "#new-fragment")
    return Promise.resolve({ ok: false, status: 401 })
  }

  expect(await loadSharedBoard(id, false, false, { navigation, api, vault })).toEqual({ error: "A2" })
  expect(navigation.hash).toBe("#new-fragment")
})
