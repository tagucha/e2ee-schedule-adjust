import { expect, test } from "vitest"
import { createVerifier } from "./token"

test("API §8.2 token format, action and reuse", () => {
  const verify = createVerifier()
  expect(verify("mock.answer.123")).toEqual({ status: 200, body: { success: true, action: "answer", hostname: "localhost" } })
  expect(verify("mock.answer.123").body).toEqual({ success: false, "error-codes": ["timeout-or-duplicate"] })
  expect(verify("mock.answer.").body).toEqual({ success: false })
  expect(verify("mock-fail.123").body).toEqual({ success: false })
  expect(verify("mock-unavailable.123").status).toBe(500)
})
