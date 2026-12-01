import { expect, test } from "vitest"
import { answerFormKeyTransition, buildUrl, parseFragment, parseRestoreUrl, Vault } from "./vault"

const seed = "A".repeat(43)
test("accepts canonical key fragments only", () => {
  expect(parseFragment("#" + seed + "." + seed, "answer")).toEqual([seed, seed])
  expect(parseFragment("#" + seed + "." + seed, "edit")).toBeNull()
  expect(parseFragment("#" + seed.slice(1) + "B", "answer")).toBeNull()
  expect(buildUrl("https://example.com", seed, "answer", [seed])).toBe(`https://example.com/${seed}/answer#${seed}`)
})

test("keeps verified keys in memory when storage writes fail", () => {
  const vault = new Vault({ getItem: () => null, setItem: () => { throw Error() }, removeItem: () => undefined })
  expect(vault.save("form", seed, seed)).toBe(false)
  expect(vault.get("form", seed)).toBe(seed)
})

test("UI仕様 §5.8 KeyRestoreForm validates URL, origin, path, presence and key in order", () => {
  const origin = "https://example.com"
  const path = `/${seed}/edit`
  expect(parseRestoreUrl("not a URL", origin, seed)).toEqual({ error: "url" })
  expect(parseRestoreUrl("https://other.example/answer#bad", origin, seed)).toEqual({ error: "origin" })
  expect(parseRestoreUrl(origin + ":8443" + path, origin, seed)).toEqual({ error: "origin" })
  expect(parseRestoreUrl(origin + `/${seed}/answer#bad`, origin, seed)).toEqual({ error: "path" })
  expect(parseRestoreUrl(origin + path + "?query=yes#bad", origin, seed)).toEqual({ error: "path" })
  expect(parseRestoreUrl(origin + path + "#", origin, seed)).toEqual({ error: "missing" })
  expect(parseRestoreUrl(origin + path + "#bad", origin, seed)).toEqual({ error: "key" })
  expect(parseRestoreUrl(origin + path + "#" + seed + "." + seed, origin, seed)).toEqual({ error: "key" })
  expect(parseRestoreUrl(buildUrl(origin, seed, "edit", [seed]), origin, seed)).toEqual({ key: seed })
})

function testVault() {
  const data = new Map<string, string>()
  const vault = new Vault({
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value) },
    removeItem: key => { data.delete(key) },
  })
  return { vault, data }
}

test("UI仕様 §3.2 a verified shared URL clears old answers even with pending delivery", () => {
  const { vault, data } = testVault()
  vault.save("form", seed, seed)
  vault.save("response", seed, "old")
  vault.save("answered", seed, "yes")
  vault.save("pending-answer", seed, "pending")
  expect(answerFormKeyTransition(seed, seed, true, true)).toBe("save_and_reset")
  expect(vault.confirmAnswerForm(seed, seed, true, true)).toBe(true)
  expect(data.get("sa:form:" + seed)).toBe(seed)
  expect(data.get("sa:response:" + seed)).toBeUndefined()
  expect(data.get("sa:answered:" + seed)).toBeUndefined()
  expect(data.get("sa:pending-answer:" + seed)).toBe("pending")
})

test("暗号仕様 §12.2 an unverified candidate never replaces keys or clears answers", () => {
  const { vault, data } = testVault()
  vault.save("form", seed, seed)
  vault.save("response", seed, "old")
  vault.save("answered", seed, "yes")
  const candidate = "B" + seed.slice(1)
  expect(answerFormKeyTransition(seed, candidate, true, false)).toBe("preserve")
  expect(vault.confirmAnswerForm(seed, candidate, true, false)).toBe(false)
  expect(data.get("sa:form:" + seed)).toBe(seed)
  expect(data.get("sa:response:" + seed)).toBe("old")
  expect(data.get("sa:answered:" + seed)).toBe("yes")
})

test("UI仕様 §3.2 deletion clears only the deleted schedule's stored keys and markers", () => {
  const { vault, data } = testVault()
  for (const kind of ["master", "form", "response", "answered", "pending-answer"] as const) {
    vault.save(kind, seed, "existing")
    vault.save(kind, "other", "existing")
  }
  vault.save("created", "", JSON.stringify({ scheduleId: seed }))
  vault.save("pending-create", "", JSON.stringify({ scheduleId: "other" }))
  vault.removeSchedule(seed)
  expect([...data.keys()]).toHaveLength(6)
  expect([...data.keys()].every(key => key.endsWith(":other") || key === "sa:pending-create")).toBe(true)
  vault.removeSchedule("other")
  expect(data.size).toBe(0)
})
