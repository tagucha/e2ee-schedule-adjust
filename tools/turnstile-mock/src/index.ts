import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { createVerifier } from "./token.ts"

const script = await readFile(new URL("./api.js", import.meta.url))
const verify = createVerifier()
const siteverifyCalls = new Map<string, number>()

createServer((request, response) => {
  if (request.method === "GET" && request.url === "/api.js") {
    response.writeHead(200, { "Content-Type": "text/javascript" }).end(script)
    return
  }
  if (request.method === "GET" && request.url?.startsWith("/verification-count?")) {
    const token = new URL(request.url, "http://localhost").searchParams.get("token") ?? ""
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
      .end(JSON.stringify({ count: siteverifyCalls.get(token) ?? 0 }))
    return
  }
  if (request.method !== "POST" || request.url !== "/siteverify") {
    response.writeHead(404).end()
    return
  }
  request.setEncoding("utf8")
  let body = ""
  request.on("data", (chunk: string) => {
    body += chunk
    if (body.length > 8192) request.destroy()
  })
  request.on("end", () => {
    const token = new URLSearchParams(body).get("response") ?? ""
    if (token.startsWith("mock.")) siteverifyCalls.set(token, (siteverifyCalls.get(token) ?? 0) + 1)
    const result = verify(token)
    response.writeHead(result.status, { "Content-Type": "application/json" }).end(JSON.stringify(result.body))
  })
}).listen(8789, "127.0.0.1")
