import { setTimeout } from "node:timers/promises"
import { pathToFileURL } from "node:url"

const colors = { red: 0xed4245, yellow: 0xfee75c, blue: 0x3498db, green: 0x57f287 }
const neutralize = value => String(value ?? "").replaceAll("@", "@\u200b")
const actionLabels = new Map([
  ["no_change", "変更なし"],
  ["blocked", "更新保留"],
  ["pr_created", "PR 作成"],
  ["pr_updated", "PR 更新"],
  ["issue_created", "Issue 作成"],
  ["pr_and_issue_created", "PR と Issue"],
])

export function buildPayload(input) {
  const failed = String(input.JOB_RESULTS ?? "").split(/\s+/).some(result =>
    result === "failure" || result === "cancelled")
  const action = input.ACTION || "no_change"
  let color = colors.green
  if (failed) color = colors.red
  else if (["blocked", "issue_created", "pr_and_issue_created"].includes(action)) color = colors.yellow
  else if (["pr_created", "pr_updated"].includes(action)) color = colors.blue

  const title = `日次の依存メンテナンス${failed ? "（失敗）" : ""}`
  let remaining = 6000 - title.length
  const fields = []
  for (const [name, value] of Object.entries({
    "実行": input.RUN_URL,
    "日付（JST）": input.RUN_DATE,
    "OSV": input.OSV_COUNT,
    "pnpm audit": input.AUDIT_COUNT,
    "更新候補": input.OUTDATED_COUNT,
    "結果": actionLabels.get(action) ?? action,
    "PR": input.PR_URL,
    "Issue": input.ISSUE_URLS,
    "ジョブ結果": input.JOB_RESULTS,
  })) {
    const limit = Math.min(1024, remaining - name.length)
    if (limit <= 0 || value === undefined || value === "") continue
    const text = neutralize(value).slice(0, limit).replace(/[\uD800-\uDBFF]$/u, "")
    if (!text) continue
    fields.push({ name, value: text })
    remaining -= name.length + text.length
  }
  return { allowed_mentions: { parse: [] }, embeds: [{ title, color, fields }] }
}

export async function notify(input, { fetcher = fetch, sleep = setTimeout,
  write = text => process.stdout.write(text) } = {}) {
  const webhook = input.DISCORD_WEBHOOK_URL
  if (!webhook) {
    write("::notice::DISCORD_WEBHOOK_URL not set; skipping\n")
    return
  }
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(webhook)) {
    throw new Error("Invalid Discord webhook URL")
  }
  const send = async () => {
    try {
      return await fetcher(webhook, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload(input)),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      })
    } catch {
      throw new Error("Discord webhook request failed")
    }
  }
  let response = await send()
  if (response.status === 429) {
    const data = await response.json().catch(() => ({}))
    const seconds = Number(data?.retry_after ?? response.headers.get("Retry-After") ?? 15)
    await sleep(Number.isFinite(seconds) ? Math.min(15, Math.max(0, seconds)) * 1000 : 15_000)
    response = await send()
  }
  if (!response.ok) throw new Error(`Discord webhook returned HTTP ${response.status}`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await notify(process.env)
  } catch (error) {
    process.stderr.write(`::error::${error.message}\n`)
    process.exitCode = 1
  }
}
