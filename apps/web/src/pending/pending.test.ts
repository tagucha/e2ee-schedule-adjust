import { expect, test } from "vitest"
import { unknownOutcome } from "./pending"

test("実装計画 §7.12 ambiguous delivery sets outcomeUnknown without mutating the pending record", () => {
  const pending = { outcomeUnknown: false }
  expect(unknownOutcome(pending).outcomeUnknown).toBe(true)
  expect(pending.outcomeUnknown).toBe(false)
})
