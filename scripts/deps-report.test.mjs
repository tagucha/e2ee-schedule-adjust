import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { audit, eligibleVersion, expiredExcludes, parseOsv, removableOverrides, validateStage } from "./deps-report.mjs"

test("OSV counts unique advisories and rejects invalid data", () => {
  assert.equal(parseOsv('{"results":[]}'), 0)
  const entry = { vulnerabilities: [{ id: "OSV-1" }, { id: "OSV-2" }] }
  assert.equal(parseOsv(JSON.stringify({ results: [{ packages: [entry, entry] }] })), 2)
  assert.throws(() => parseOsv("{"))
  assert.throws(() => parseOsv("{}"), /Invalid OSV/)
  assert.throws(() => parseOsv('{"results":[{}]}'), /Invalid OSV/)
})

const auditResult = low => ({
  code: low ? 1 : 0,
  stdout: JSON.stringify({
    advisories: low ? { foo: { severity: "low" } } : {},
    metadata: { vulnerabilities: { info: 0, low, moderate: 0, high: 0, critical: 0 } },
  }),
  stderr: "",
})

test("audit retries transient failures and reports real findings", async () => {
  const delays = []
  const networkError = { code: 1, stdout: "", stderr: "ERR_PNPM_AUDIT_503" }
  const results = [networkError, networkError, networkError, auditResult(1)]
  assert.equal((await audit(async () => results.shift(), async ms => delays.push(ms))).count, 1)
  assert.deepEqual(delays, [1000, 2000, 4000])
  assert.equal((await audit(async () => auditResult(0))).count, 0)
})

test("audit rejects query errors and never retries malformed success", async () => {
  const noRetry = () => assert.fail("unexpected retry")
  await assert.rejects(audit(async () => ({ code: 1, stdout: '{"error":{}}', stderr: "" }), noRetry), /query failed/)
  await assert.rejects(audit(async () => ({ code: 0, stdout: "{", stderr: "" }), noRetry), /invalid JSON/)
})

test("eligible versions respect release age, stability and major version", () => {
  const stable = "2026-11-25T00:00:00Z"
  const cutoff = Date.parse(stable)
  const versions = ["1.2.0", "1.1.9", "2.0.0", "3.0.0-beta.1", "3.0.0"]
  const time = Object.fromEntries(versions.map(version => [version, stable]))
  time["3.0.0"] = "2026-11-25T00:00:01Z"
  assert.deepEqual(eligibleVersion("1.1.0", versions, time, cutoff), { version: "2.0.0", kind: "major" })
  assert.deepEqual(eligibleVersion("1.1.0", versions.filter(v => v !== "2.0.0"), time, cutoff),
    { version: "1.2.0", kind: "minor/patch" })
  assert.equal(eligibleVersion("3.0.0", versions, time, cutoff), undefined)
})

test("only exact release-age exceptions at the cutoff or older expire", async () => {
  const stamp = "2026-11-25T00:00:00Z"
  const metadata = async name => ({ time: { "1.0.0": name === "@scope/old" ? stamp : "2026-12-01" } })
  assert.deepEqual(await expiredExcludes(["@scope/old@1.0.0", "new@1.0.0", "permanent@*"],
    metadata, Date.parse(stamp)), ["@scope/old@1.0.0"])
})

test("a newer parent must satisfy the upstream range before an override looks removable", async () => {
  const lock = { snapshots: {
    "app@1.0.0": { dependencies: { plugin: "0.7.0" } },
    "plugin@0.7.0": { dependencies: { foo: "2.0.0" } },
  } }
  const now = "2026-11-25T00:00:00Z"
  let upstreamRange = "^0.7.0"
  const metadata = async name => ({
    plugin: { versions: ["0.7.1", "0.8.0"], time: { "0.7.1": now, "0.8.0": now } },
    "plugin@0.7.0": { dependencies: { foo: "^1.0.0" } },
    "plugin@0.7.1": { dependencies: { foo: "^2.0.0" } },
    "plugin@0.8.0": { dependencies: { foo: "^1.0.0" } },
    "app@1.0.0": { dependencies: { plugin: upstreamRange } },
  })[name]
  const overrides = { "plugin>foo@<2": "2.0.0" }
  assert.deepEqual(await removableOverrides(overrides, lock, metadata, Date.parse(now)), ["plugin>foo@<2"])
  upstreamRange = "0.7.0"
  assert.deepEqual(await removableOverrides(overrides, lock, metadata, Date.parse(now)), [])
})

const workspace = "minimumReleaseAge: 10080\nminimumReleaseAgeExclude: [foo@1.0.0]\nallowBuilds: {foo: true}\nenablePrePostScripts: false\n"
const lock = "lockfileVersion: '9.0'\npackages: {}\n"
const manifest = JSON.stringify({ scripts: { test: "node test" }, dependencies: { foo: "1.0.0" } })
const gateCases = [
  ["dependency version bump", "package.json", manifest.replace("1.0.0", "1.0.1")],
  ["script edit", "package.json", manifest.replace("node test", "node other"), /protected key: scripts/],
  ["allowBuilds edit", "pnpm-workspace.yaml", workspace.replace("true", "false"), /protected key: allowBuilds/],
  ["enablePrePostScripts edit", "pnpm-workspace.yaml", workspace.replace("enablePrePostScripts: false", "enablePrePostScripts: true"), /protected key: enablePrePostScripts/],
  ["minimumReleaseAge edit", "pnpm-workspace.yaml", workspace.replace("10080", "1440"), /protected key: minimumReleaseAge/],
  ["deprecation message with URL", "pnpm-lock.yaml", lock.replace("{}", '\n  foo@1.0.1:\n    deprecated: "Merged into tsx: https://tsx.hirok.io"\n    resolution: {integrity: sha512-123}')],
  ["new exclusion", "pnpm-workspace.yaml", workspace.replace("foo@1.0.0", "bar@1.0.0"), /release-age exclusion/],
  ["disallowed file", "README.md", "changed", /disallowed change/],
  ["non-registry URL", "pnpm-lock.yaml", lock.replace("{}", "{foo: {resolution: {tarball: https://example.com/foo}}}"), /non-registry reference/],
  ["non-registry specifier", "pnpm-lock.yaml", lock + "importers: {.: {dependencies: {foo: {specifier: file:../foo, version: 1.0.0}}}}\n", /non-registry reference/],
  ["non-registry version", "pnpm-lock.yaml", lock + "catalogs: {default: {foo: {specifier: 1.0.0, version: git+ssh://example.com/foo}}}\n", /non-registry reference/],
  ["non-registry relative directory", "pnpm-lock.yaml", lock.replace("{}", "{foo: {resolution: {directory: ../foo}}}"), /non-registry resolution/],
]

for (const [name, file, changed, error] of gateCases) {
  test(`stage gate: ${name}`, async t => {
    const cwd = await mkdtemp(join(tmpdir(), "deps-stage-"))
    t.after(() => rm(cwd, { recursive: true, force: true }))
    const git = (...args) => execFileSync("git", args, { cwd })
    git("init", "--quiet")
    await Promise.all([
      writeFile(join(cwd, "package.json"), manifest),
      writeFile(join(cwd, "pnpm-workspace.yaml"), workspace),
      writeFile(join(cwd, "pnpm-lock.yaml"), lock),
      writeFile(join(cwd, "README.md"), "original"),
    ])
    git("add", ".")
    git("-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false",
      "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "fixture")
    await writeFile(join(cwd, file), changed)
    git("add", "--", file)
    if (error) await assert.rejects(validateStage(cwd), error)
    else await validateStage(cwd)
  })
}
