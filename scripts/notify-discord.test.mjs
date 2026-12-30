import assert from "node:assert/strict"
import test from "node:test"
import { buildPayload, notify } from "./notify-discord.mjs"

test("Discord notification color precedence", () => {
  const color = (ACTION, JOB_RESULTS) => buildPayload({ ACTION, JOB_RESULTS }).embeds[0].color
  assert.equal(color(), 0x57f287)
  assert.equal(color("no_change", "success skipped"), 0x57f287)
  assert.equal(color("pr_created"), 0x3498db)
  assert.equal(color("pr_updated"), 0x3498db)
  assert.equal(color("issue_created"), 0xfee75c)
  assert.equal(color("blocked"), 0xfee75c)
  assert.equal(color("blocked", "success cancelled"), 0xed4245)
  assert.equal(color("blocked", "failure skipped"), 0xed4245)
  assert.equal(color("pr_and_issue_created"), 0xfee75c)
  assert.equal(color("pr_and_issue_created", "success cancelled"), 0xed4245)
  assert.equal(color("pr_created", "failure skipped"), 0xed4245)
})

test("Discord payload suppresses mentions and caps field and total length", () => {
  const long = "@everyone " + "x".repeat(1200)
  const payload = buildPayload(Object.fromEntries(
    ["RUN_DATE", "OSV_COUNT", "AUDIT_COUNT", "OUTDATED_COUNT", "ACTION",
      "PR_URL", "ISSUE_URLS", "RUN_URL", "JOB_RESULTS"].map(key => [key, long]),
  ))
  assert.deepEqual(payload.allowed_mentions, { parse: [] })
  const [embed] = payload.embeds
  assert.ok(embed.title.length <= 256)
  for (const field of embed.fields) {
    assert.ok(field.value.length <= 1024)
    assert.ok(field.value.startsWith("@\u200beveryone"))
  }
  assert.equal(embed.title.length + embed.fields.reduce((sum, field) =>
    sum + field.name.length + field.value.length, 0), 6000)
})

test("Discord displays Japanese titles, fields and known actions", () => {
  const input = { RUN_URL: "run", RUN_DATE: "2026-12-03", OSV_COUNT: "1", AUDIT_COUNT: "2",
    OUTDATED_COUNT: "3", PR_URL: "pr", ISSUE_URLS: "issue", JOB_RESULTS: "failure" }
  const [embed] = buildPayload(input).embeds
  assert.equal(embed.title, "日次の依存メンテナンス（失敗）")
  assert.deepEqual(embed.fields.map(field => field.name),
    ["実行", "日付（JST）", "OSV", "pnpm audit", "更新候補", "結果", "PR", "Issue", "ジョブ結果"])
  for (const [action, label] of [
    ["", "変更なし"], ["no_change", "変更なし"], ["blocked", "更新保留"], ["pr_created", "PR 作成"],
    ["pr_updated", "PR 更新"], ["issue_created", "Issue 作成"],
    ["pr_and_issue_created", "PR と Issue"], ["toString", "toString"],
  ]) {
    const [normal] = buildPayload({ ACTION: action }).embeds
    assert.equal(normal.title, "日次の依存メンテナンス")
    assert.deepEqual(normal.fields, [{ name: "結果", value: label }])
  }
})

test("missing webhook logs a notice and invalid webhook is rejected before sending", async () => {
  const fetcher = () => assert.fail("unexpected fetch")
  const notices = []
  await notify({}, { fetcher, write: notice => notices.push(notice) })
  assert.deepEqual(notices, ["::notice::DISCORD_WEBHOOK_URL not set; skipping\n"])
  await assert.rejects(notify({ DISCORD_WEBHOOK_URL: "https://discord.com.example.com/api/webhooks/secret" },
    { fetcher }), /^Error: Invalid Discord webhook URL$/)
})

test("Discord retries 429 one time with a maximum 15-second delay", async () => {
  let attempts = 0
  const delays = []
  const fetcher = async (_url, options) => {
    assert.equal(options.redirect, "error")
    assert.ok(options.signal instanceof AbortSignal)
    attempts++
    return new Response('{"retry_after": 75}', { status: 429 })
  }
  await assert.rejects(notify({ DISCORD_WEBHOOK_URL: "https://discord.com/api/webhooks/test" },
    { fetcher, sleep: async ms => delays.push(ms) }), /HTTP 429/)
  assert.equal(attempts, 2)
  assert.deepEqual(delays, [15000])
})
