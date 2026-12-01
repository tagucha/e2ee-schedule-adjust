export function createVerifier() {
  const used = new Set<string>()
  return (token: string) => {
    if (token.startsWith("mock-unavailable.")) return { status: 500, body: { success: false } }
    const match = /^mock\.([a-z-]+)\.([\w-]+)$/.exec(token)
    if (!match) return { status: 200, body: { success: false } }
    if (used.has(token)) return { status: 200, body: { success: false, "error-codes": ["timeout-or-duplicate"] } }
    used.add(token)
    return { status: 200, body: { success: true, action: match[1], hostname: "localhost" } }
  }
}
