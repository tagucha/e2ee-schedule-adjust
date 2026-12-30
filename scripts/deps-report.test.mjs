import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { parse, stringify } from "yaml"
import * as depsReport from "./deps-report.mjs"
import { audit, eligibleVersion, expiredExcludes, osvAffects, parseOsv, releaseAgeExceptions,
  removableOverrides, validateStage } from "./deps-report.mjs"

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

const affectedRange = (events, type = "SEMVER") => ({ ranges: [{ type, events }] })

test("OSV handles fixed, last affected, reintroduced and explicit versions", () => {
  const range = affectedRange([
    { introduced: "0" }, { fixed: "1.0.1" },
    { introduced: "1.1.0" }, { last_affected: "1.1.2" },
    { introduced: "2.0.0" },
  ], "ECOSYSTEM")
  for (const version of ["1.0.0", "1.1.0", "1.1.2", "2.0.0"]) {
    assert.equal(osvAffects(version, [range]), true, version)
  }
  for (const version of ["1.0.1", "1.0.9", "1.1.3", "1.9.0"]) {
    assert.equal(osvAffects(version, [range]), false, version)
  }
  assert.equal(osvAffects("1.0.1", [{ ...range, versions: ["1.0.1"] }]), true)
  assert.equal(osvAffects("1.0.1", [{ versions: ["1.0.0"] }]), false)
})

test("OSV treats missing, malformed, and unsupported affected data as affected", () => {
  const opens = [{ introduced: "0" }]
  for (const item of [
    {}, { versions: ["invalid"] }, { ranges: {} }, { versions: "1.0.1" },
    affectedRange([...opens, { fixed: "1.0.1" }], "GIT"),
    affectedRange([...opens, { limit: "1.0.1" }]),
    affectedRange([...opens, { fixed: "not-semver" }]),
    affectedRange([{ fixed: "1.0.1" }]),
    affectedRange([...opens, { fixed: "1.0.1", unexpected: "1.0.2" }]),
    affectedRange([{ introduced: "1.0.1" }, { fixed: "1.0.0" }]),
  ]) {
    assert.equal(osvAffects("1.0.1", [item]), true, JSON.stringify(item))
  }
  assert.equal(osvAffects("1.0.1", []), true)
})

const now = Date.parse("2026-12-03T00:00:00Z")
const pkg = { name: "@scope/foo", ecosystem: "npm" }
const timestamp = "2026-12-01T16:00:00Z"
const osvReport = (...vulnerabilities) => ({ results: [{ packages: [
  { package: { ...pkg, version: "1.0.0" }, vulnerabilities },
] }] })
const osvFinding = (id, until, end = "fixed") => ({
  id, affected: [{ package: pkg, ...affectedRange([{ introduced: "0" }, { [end]: until }]) }],
})
const auditFinding = {
  module_name: pkg.name, github_advisory_id: "GHSA-1", findings: [{ version: "1.0.0" }],
  vulnerable_versions: "<1.0.3", patched_versions: ">=1.0.1",
}
const metadataFor = time => new Map([[pkg.name, { time, versions: [...Object.keys(time), "1.0.99"] }]])
const candidate = {
  entry: "@scope/foo@1.0.3", package: pkg.name, version: "1.0.3",
  advisories: ["GHSA-1", "OSV-1"], publishedAt: Date.parse(timestamp), expiresOn: "2026-12-09",
}

test("release-age exceptions use the lowest published same-major stable version safe across both sources", () => {
  const input = {
    osv: osvReport(osvFinding("OSV-1", "1.0.1"), osvFinding("OSV-1", "1.0.1")),
    audit: { advisories: { "1": auditFinding, "2": { ...auditFinding, github_advisory_id: "", id: 2 } } },
    metadata: metadataFor({
      "1.0.0": timestamp, "1.0.1": timestamp, "1.0.2": timestamp, "1.0.3-beta.1": timestamp,
      "1.0.3": timestamp, "1.0.4": timestamp, "2.0.0": timestamp,
    }),
    now, minimumReleaseAge: 10080, existingExcludes: [],
  }
  assert.deepEqual(releaseAgeExceptions(input), [{ ...candidate, advisories: ["2", "GHSA-1", "OSV-1"] }])
  assert.deepEqual(releaseAgeExceptions({ ...input, audit: [{ ...auditFinding, vulnerable_versions: "invalid" }] }), [])
  assert.deepEqual(releaseAgeExceptions({ ...input,
    osv: osvReport(osvFinding("OSV-1", "1.1.0", "last_affected")) }), [])
})

const ageInput = {
  audit: [auditFinding], now, minimumReleaseAge: 10080,
  metadata: metadataFor({ "1.0.2": timestamp, "1.0.3": timestamp, "1.0.4": timestamp }),
}
const auditCandidate = { ...candidate, advisories: ["GHSA-1"] }

test("a safe version at the release-age cutoff makes a new exception unnecessary", () => {
  assert.deepEqual(releaseAgeExceptions({ ...ageInput,
    metadata: metadataFor({ "1.0.2": "2026-11-01", "1.0.3": "2026-11-26T00:00:00Z", "1.0.4": timestamp }),
  }), [])
  assert.deepEqual(releaseAgeExceptions({ ...ageInput,
    metadata: metadataFor({ "1.0.2": "2026-11-01", "1.0.3": timestamp }),
  }), [auditCandidate])
})

test("a safe age-eligible version suppresses an exception even when it has a higher version", () => {
  assert.deepEqual(releaseAgeExceptions({ ...ageInput,
    metadata: metadataFor({ "1.0.3": timestamp, "1.0.4": "2026-11-01" }),
  }), [])
})

test("only published safe existing exclusions suppress new exceptions in the same major", () => {
  for (const version of ["1.0.3", "1.0.4"]) {
    const entry = `${pkg.name}@${version}`
    const input = { ...ageInput, existingExcludes: [entry] }
    assert.deepEqual(releaseAgeExceptions(input), [auditCandidate])
    assert.deepEqual(releaseAgeExceptions({ ...input, lock: { snapshots: { [entry]: {} } } }), [])
  }
  assert.deepEqual(releaseAgeExceptions({ ...ageInput,
    existingExcludes: [`${pkg.name}@1.0.2`, `${pkg.name}@1.0.5`],
    metadata: metadataFor({ "1.0.2": timestamp, "1.0.3": timestamp, "1.0.5": "2026-12-05" }),
  }), [auditCandidate])
  assert.deepEqual(releaseAgeExceptions({ ...ageInput,
    audit: [{ ...auditFinding, findings: [{ version: "1.0.0" }, { version: "2.0.0" }],
      vulnerable_versions: "<1.0.3 || >=2.0.0 <2.0.1", patched_versions: ">=1.0.3 <2 || >=2.0.1" }],
    metadata: metadataFor({ "1.0.3": timestamp, "2.0.1": timestamp }),
    existingExcludes: [`${pkg.name}@2.0.1`],
    lock: { snapshots: { [`${pkg.name}@2.0.1`]: {} } },
  }), [auditCandidate])
})

test("empty or whitespace-only audit patched_versions does not establish a fix", () => {
  assert.deepEqual(releaseAgeExceptions(ageInput), [auditCandidate])
  for (const patched_versions of ["", " \t\n "]) {
    assert.deepEqual(releaseAgeExceptions({ ...ageInput, audit: [{ ...auditFinding, patched_versions }] }), [])
  }
})

test("OSV alone proposes only published fixed events inside the release age window", () => {
  const input = { audit: [], now, minimumReleaseAge: 10080,
    metadata: metadataFor({ "1.0.1": "2026-11-26T00:00:00Z", "1.0.2": "2026-12-04T00:00:00Z",
      "1.0.3": timestamp, "1.0.4": timestamp, "1.0.5": "invalid", "2.0.0": timestamp }) }
  for (const fixed of ["1.0.1", "1.0.2", "1.0.5", "1.0.99", "2.0.0"]) {
    assert.deepEqual(releaseAgeExceptions({ ...input, osv: osvReport(osvFinding("OSV-1", fixed)) }), [], fixed)
  }
  assert.deepEqual(releaseAgeExceptions({ ...input, osv: osvReport(osvFinding("OSV-1", "1.0.3")) }),
    [{ ...candidate, advisories: ["OSV-1"] }])
  for (const patched_versions of ["<0.0.0", "invalid"]) {
    assert.deepEqual(releaseAgeExceptions({ ...input, audit: [{ ...auditFinding, patched_versions }] }), [])
  }
})

const workspace = "minimumReleaseAge: 10080\nminimumReleaseAgeExclude:\n  - foo@1.0.0\nallowBuilds: {foo: true}\nenablePrePostScripts: false\n"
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

async function stageFixture(t, initial = {}) {
  const cwd = await mkdtemp(join(tmpdir(), "deps-stage-"))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync("git", args, { cwd })
  git("init", "--quiet")
  await mkdir(join(cwd, "apps/web"), { recursive: true })
  await Promise.all(Object.entries({
    "package.json": manifest,
    "pnpm-workspace.yaml": workspace,
    "pnpm-lock.yaml": lock,
    "README.md": "original",
    ...initial,
  }).map(([file, content]) => writeFile(join(cwd, file), content)))
  git("add", ".")
  git("-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "-m", "fixture")
  async function stage(file, changed) {
    await writeFile(join(cwd, file), changed)
    git("add", "--", file)
  }
  return { cwd, stage }
}

const exclusionComment = "  # GHSA-1、OSV-1。2026-12-09 に待機期間が満了する。\n"
const exclusionItem = "  - '@scope/foo@1.0.3'\n"
const oldItem = "  - foo@1.0.0\n"
const packageLock = lock.replace("{}", "{'@scope/foo@1.0.3': {}}")
const usedByImporter = "importers: {.: {devDependencies: {'@scope/foo': {version: '1.0.3(peer@2.0.0)'}}}}\n"
const usedBySnapshot = "snapshots: {'@scope/foo@1.0.3(peer@2.0.0)': {}}\n"
const usedByDependency = "snapshots: {'parent@2.0.0': {optionalDependencies: {'@scope/foo': '1.0.3'}}}\n"
const trustedReport = { releaseAgeExceptions: [candidate] }

for (const [name, entries, stagedLock, report, error] of [
  ["first item comment, importer resolution", exclusionComment + exclusionItem, packageLock + usedByImporter, trustedReport],
  ["second item comment, snapshot key", oldItem + exclusionComment + exclusionItem, packageLock + usedBySnapshot, trustedReport],
  ["snapshot dependency", exclusionComment + exclusionItem, packageLock + usedByDependency, trustedReport],
  ["package must be present", exclusionComment + exclusionItem, lock + usedBySnapshot,
    trustedReport, /not used in the staged lockfile/],
  ["package record alone is insufficient", exclusionComment + exclusionItem, packageLock,
    trustedReport, /not used in the staged lockfile/],
  ["first comment cannot approve the second item", exclusionComment + oldItem + exclusionItem, packageLock + usedByImporter,
    trustedReport, /missing the advisory or expiration comment/],
  ["all advisory IDs must be present", exclusionComment.replace("GHSA-1、", "") + exclusionItem,
    packageLock + usedByImporter, trustedReport, /missing the advisory or expiration comment/],
  ["wrong expiration", exclusionComment.replace("12-09", "12-08") + exclusionItem, packageLock + usedByImporter,
    trustedReport, /missing the advisory or expiration comment/],
  ["advisory must match an entire ID", exclusionComment.replace("OSV-1", "OSV-11") + exclusionItem, packageLock + usedByImporter,
    trustedReport, /missing the advisory or expiration comment/],
  ["flow sequence", "  ['@scope/foo@1.0.3']\n", packageLock + usedByImporter,
    trustedReport, /unauthorized release-age exclusion/],
  ["duplicate entries", exclusionComment + exclusionItem.repeat(2), packageLock + usedByImporter,
    trustedReport, /Invalid release-age exclusions/],
  ["non-string entries", "  - 7\n", lock, trustedReport, /Invalid release-age exclusions/],
  ["missing report", exclusionComment + exclusionItem, packageLock + usedByImporter,
    undefined, /unauthorized release-age exclusion/],
  ["candidate omitted from report", exclusionComment + exclusionItem, packageLock + usedByImporter,
    { releaseAgeExceptions: [] }, /unauthorized release-age exclusion/],
  ["unusable report", exclusionComment + exclusionItem, packageLock + usedByImporter,
    { releaseAgeExceptions: [{ entry: candidate.entry }] }, /unauthorized release-age exclusion/],
  ["ranges are prohibited", exclusionComment + exclusionItem.replace("1.0.3", "^1.0.3"), packageLock + usedByImporter,
    trustedReport, /unauthorized release-age exclusion/],
  ["removal is allowed", "", lock, undefined],
]) {
  test(`stage gate: ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t)
    const updated = entries ? workspace.replace(oldItem, entries)
      : workspace.replace("minimumReleaseAgeExclude:\n" + oldItem, "")
    await stage("pnpm-workspace.yaml", updated)
    await stage("pnpm-lock.yaml", stagedLock)
    // Validation must read the index instead of this unstaged lockfile.
    await writeFile(join(cwd, "pnpm-lock.yaml"), lock)
    if (error) await assert.rejects(validateStage(cwd, report), error)
    else assert.deepEqual(await validateStage(cwd, report), entries ? [candidate] : [])
  })
}

const cli = fileURLToPath(new URL("./deps-report.mjs", import.meta.url))

const oldPnpm = "12.23.0"
const newPnpm = "12.24.0"
const pnpmUpdate = { name: "pnpm", current: oldPnpm, version: newPnpm, kind: "minor/patch" }
const pnpmReport = { updates: [pnpmUpdate] }
const pnpmManifest = packageManager => JSON.stringify({ ...JSON.parse(manifest), packageManager })
const pnpmImporter = version =>
  `importers: {.: {configDependencies: {}, packageManagerDependencies: {pnpm: {specifier: ${version}, version: ${version}}}}}\n`
const pnpmDocument = version => "---\n" +
  lock.replace("{}", `{pnpm@${version}: {}, '@pnpm/exe.linux-x64@${version}': {}}`) +
  pnpmImporter(version) +
  `snapshots: {pnpm@${version}: {optionalDependencies: {'@pnpm/exe.linux-x64': ${version}}}}\n`
const protectedPnpm = /protected key: packageManager/

for (const [name, before, after, report, error] of [
  ["same-major update", oldPnpm, newPnpm, pnpmReport],
  ["release-age exception in the report", oldPnpm, newPnpm, { releaseAgeExceptions: [{ package: "pnpm", version: newPnpm }] }],
  ["major update", oldPnpm, "13.0.0", { updates: [{ ...pnpmUpdate, version: "13.0.0" }] }, protectedPnpm],
  ["downgrade", oldPnpm, "12.22.0", { updates: [{ ...pnpmUpdate, version: "12.22.0" }] }, protectedPnpm],
  ["unlisted update", oldPnpm, newPnpm, { updates: [] }, protectedPnpm],
  ["missing report", oldPnpm, newPnpm, undefined, protectedPnpm],
  ["non-matching current version", oldPnpm, newPnpm, { updates: [{ ...pnpmUpdate, current: "12.22.0" }] }, protectedPnpm],
  ["non-matching update kind", oldPnpm, newPnpm, { updates: [{ ...pnpmUpdate, kind: "major" }] }, protectedPnpm],
  ["prerelease", oldPnpm, "12.24.0-rc.1", { updates: [{ ...pnpmUpdate, version: "12.24.0-rc.1" }] }, protectedPnpm],
  ["integrity suffix", oldPnpm, "12.24.0+sha256.abcd", pnpmReport, protectedPnpm],
  ["URL", oldPnpm, "https://example.com/pnpm.tgz", pnpmReport, protectedPnpm],
  ["noncanonical existing version", "v12.23.0", newPnpm, pnpmReport, protectedPnpm],
]) {
  test(`stage gate: pnpm ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, { "package.json": pnpmManifest(`pnpm@${before}`) })
    await stage("package.json", pnpmManifest(`pnpm@${after}`))
    if (error) await assert.rejects(validateStage(cwd, report), error)
    else assert.deepEqual(await validateStage(cwd, report), [])
  })
}

for (const [name, before, after, file] of [
  ["different package manager", `pnpm@${oldPnpm}`, "yarn@4.0.0", "package.json"],
  ["non-pnpm base", "yarn@4.0.0", `pnpm@${newPnpm}`, "package.json"],
  ["root field addition", undefined, `pnpm@${newPnpm}`, "package.json"],
  ["root field removal", `pnpm@${oldPnpm}`, undefined, "package.json"],
  ["subpackage update", `pnpm@${oldPnpm}`, `pnpm@${newPnpm}`, "apps/web/package.json"],
  ["subpackage field addition", undefined, `pnpm@${newPnpm}`, "apps/web/package.json"],
]) {
  test(`stage gate: rejects ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, { [file]: pnpmManifest(before) })
    await stage(file, pnpmManifest(after))
    await assert.rejects(validateStage(cwd, pnpmReport), protectedPnpm)
  })
}

test("stage gate: validates the pnpm version in the final staged lock document", async t => {
  const { cwd, stage } = await stageFixture(t, { "package.json": pnpmManifest(`pnpm@${oldPnpm}`) })
  await stage("package.json", pnpmManifest(`pnpm@${newPnpm}`))
  await stage("pnpm-lock.yaml", lock + pnpmImporter(oldPnpm))
  await writeFile(join(cwd, "pnpm-lock.yaml"), lock + pnpmImporter(newPnpm))
  await assert.rejects(validateStage(cwd, pnpmReport), /staged lockfile/)
  await stage("pnpm-lock.yaml", lock + pnpmImporter(newPnpm))
  assert.deepEqual(await validateStage(cwd, pnpmReport), [])
})

for (const [name, alter, error] of [
  ["matching update", value => value],
  ["stale version", () => pnpmDocument(oldPnpm), /staged lockfile/],
  ["modified config dependency", value => value.replace("configDependencies: {}", "configDependencies: {foo: 1.0.0}"), /protected/],
  ["unrelated package", value => value.replace("packages: {", "packages: {foo@1.0.0: {}, "), /protected/],
  ["non-registry resolution", value => value.replace("pnpm@12.24.0: {}", "pnpm@12.24.0: {resolution: {tarball: https://example.com/pnpm.tgz}}"), /non-registry/],
  ["new platform package", value => value.replace("packages: {", "packages: {'@pnpm/exe.win32-x64@12.24.0': {}, "), /protected pnpm lockfile entries/],
  ["removed platform package", value => value.replace(", '@pnpm/exe.linux-x64@12.24.0': {}", ""), /protected pnpm lockfile entries/],
  ["old pnpm package remains", value => value.replace("packages: {", "packages: {pnpm@12.23.0: {}, "), /protected pnpm lockfile entries/],
  ["old executable package remains", value => value.replace("packages: {", "packages: {'@pnpm/exe.linux-x64@12.23.0': {}, "), /protected pnpm lockfile entries/],
  ["old pnpm snapshot remains", value => value.replace("snapshots: {", "snapshots: {pnpm@12.23.0: {}, "), /protected pnpm lockfile entries/],
  ["arbitrary optional dependency", value => value.replace("'@pnpm/exe.linux-x64':", "foo:"), /protected pnpm snapshot dependencies/],
  ["link dependency", value => value.replace("optionalDependencies: {'@pnpm/exe.linux-x64': 12.24.0}", "dependencies: {'@pnpm/exe.linux-x64': 'link:../../local'}"), /protected pnpm snapshot dependencies/],
  ["file optional dependency", value => value.replace("'@pnpm/exe.linux-x64': 12.24.0", "'@pnpm/exe.linux-x64': 'file:./local.tgz'"), /protected pnpm snapshot dependencies/],
  ["stale optional dependency", value => value.replace("'@pnpm/exe.linux-x64': 12.24.0", "'@pnpm/exe.linux-x64': 12.23.0"), /protected pnpm snapshot dependencies/],
]) {
  test(`stage gate: pnpm bootstrap lock document with ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, {
      "package.json": pnpmManifest(`pnpm@${oldPnpm}`),
      "pnpm-lock.yaml": pnpmDocument(oldPnpm) + "---\n" + lock,
    })
    await stage("package.json", pnpmManifest(`pnpm@${newPnpm}`))
    await stage("pnpm-lock.yaml", alter(pnpmDocument(newPnpm)) + "---\n" + lock)
    if (error) await assert.rejects(validateStage(cwd, pnpmReport), error)
    else assert.deepEqual(await validateStage(cwd, pnpmReport), [])
  })
}

const protectedLockDocuments = /Candidate changed protected lockfile documents/
const finalLockDocument = "---\n" + lock
const bootstrapLock = pnpmDocument(oldPnpm) + finalLockDocument
for (const [name, before, after, updatePnpm] of [
  ["added document", bootstrapLock, bootstrapLock + finalLockDocument, false],
  ["removed document", bootstrapLock, finalLockDocument, false],
  ["first document edit without an update", bootstrapLock, pnpmDocument(newPnpm) + finalLockDocument, false],
  ["first document edit outside the pnpm document", finalLockDocument.repeat(2),
    finalLockDocument.replace("packages: {}", "packages: {foo@1.0.0: {}}") + finalLockDocument, true],
  ["middle document edit during an update", pnpmDocument(oldPnpm) + finalLockDocument.repeat(2),
    pnpmDocument(newPnpm) + finalLockDocument.replace("packages: {}", "packages: {foo@1.0.0: {}}") + finalLockDocument, true],
]) {
  test(`stage gate: rejects ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, {
      "package.json": pnpmManifest(`pnpm@${oldPnpm}`),
      "pnpm-lock.yaml": before,
    })
    if (updatePnpm) await stage("package.json", pnpmManifest(`pnpm@${newPnpm}`))
    await stage("pnpm-lock.yaml", after)
    await assert.rejects(validateStage(cwd, pnpmReport), protectedLockDocuments)
  })
}

test("stage gate: a pnpm snapshot cannot justify an exclusion at a different importer version", async t => {
  const first = pnpmDocument(newPnpm).replace(pnpmImporter(newPnpm), pnpmImporter(oldPnpm))
  const { cwd, stage } = await stageFixture(t, { "pnpm-lock.yaml": first + finalLockDocument })
  const exception = { ...candidate, entry: `pnpm@${newPnpm}`, package: "pnpm", version: newPnpm }
  await stage("pnpm-workspace.yaml", workspace.replace(oldItem, exclusionComment + `  - ${exception.entry}\n`))
  await assert.rejects(validateStage(cwd, { releaseAgeExceptions: [exception] }), /not used in the staged lockfile/)
})

test("stage gate: pnpm update with an approved release-age exclusion", async t => {
  const { cwd, stage } = await stageFixture(t, {
    "package.json": pnpmManifest(`pnpm@${oldPnpm}`),
    "pnpm-lock.yaml": pnpmDocument(oldPnpm) + "---\n" + lock,
  })
  const exception = { ...candidate, entry: `pnpm@${newPnpm}`, package: "pnpm", version: newPnpm }
  const report = { releaseAgeExceptions: [exception] }
  await stage("package.json", pnpmManifest(exception.entry))
  // Omit pnpm's snapshot so only packageManagerDependencies establishes use.
  await stage("pnpm-lock.yaml", pnpmDocument(newPnpm).split("snapshots:")[0] + "---\n" + lock)
  await stage("pnpm-workspace.yaml", workspace.replace(oldItem, `  - ${exception.entry}\n`))
  await assert.rejects(validateStage(cwd, report), /missing the advisory or expiration comment/)
  await stage("pnpm-workspace.yaml", workspace.replace(oldItem, exclusionComment + `  - ${exception.entry}\n`))
  assert.deepEqual(await validateStage(cwd, report), [exception])
})

test("validate-stage CLI rejects a pnpm update without --report", async t => {
  const { cwd, stage } = await stageFixture(t, { "package.json": pnpmManifest(`pnpm@${oldPnpm}`) })
  await stage("package.json", pnpmManifest(`pnpm@${newPnpm}`))
  assert.throws(() => execFileSync(process.execPath, [cli, "validate-stage"], { cwd, stdio: "pipe" }), { status: 2 })
})

test("report CLI writes the SHA-256 of the exact artifact bytes to GITHUB_OUTPUT", async t => {
  const { cwd } = await stageFixture(t)
  const output = join(cwd, "github-output")
  await writeFile(join(cwd, "osv.json"), JSON.stringify({ results: [] }))
  await writeFile(join(cwd, "pnpm"), `#!/usr/bin/env node
const result = { audit: ${auditResult(0).stdout}, outdated: {}, view: { time: {}, versions: [] } }
process.stdout.write(JSON.stringify(result[process.argv[2]]))
`, { mode: 0o755 })
  execFileSync(process.execPath, [cli, "report", "--osv", "osv.json", "--out", "report.json"],
    { cwd, env: { ...process.env, PATH: `${cwd}:${process.env.PATH}`, GITHUB_OUTPUT: output, OSV_OUTCOME: "success" } })
  const bytes = await readFile(join(cwd, "report.json"))
  assert.deepEqual(JSON.parse(bytes).releaseAgeExceptions, [])
  const hash = createHash("sha256").update(bytes).digest("hex")
  assert.ok((await readFile(output, "utf8")).split("\n").includes(`report_sha256=${hash}`))
})

test("validate-stage CLI publishes only accepted report entries and rejects invalid JSON", async t => {
  const { cwd, stage } = await stageFixture(t)
  await stage("pnpm-workspace.yaml", workspace.replace(oldItem, exclusionComment + exclusionItem))
  await stage("pnpm-lock.yaml", packageLock + usedByImporter)
  const output = join(cwd, "github-output")
  await writeFile(join(cwd, "decision.json"), JSON.stringify({ decision: "pr", issues: [] }))
  const validate = () => execFileSync(process.execPath,
    [cli, "validate-stage", "--report", "report.json", "--decision", "decision.json"],
    { cwd, env: { ...process.env, GITHUB_OUTPUT: output }, stdio: "pipe" })
  await writeFile(join(cwd, "report.json"), "{")
  assert.throws(validate, { status: 2 })
  await writeFile(join(cwd, "report.json"), JSON.stringify({
    osv: { results: [] }, audit: [], releaseAgeExceptions: [candidate, { entry: "unused@1.0.0" }],
  }))
  validate()
  assert.equal(await readFile(output, "utf8"), `gate=pass\nrelease_age_exceptions=${JSON.stringify([candidate])}\n`)
})

for (const [name, file, changed, error] of gateCases) {
  test(`stage gate: ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t)
    await stage(file, changed)
    if (error) await assert.rejects(validateStage(cwd), error)
    else await validateStage(cwd)
  })
}

test("metadata caches each package and field set independently", async () => {
  const calls = []
  const metadata = depsReport.createMetadata(async (program, args) => {
    calls.push([program, ...args])
    return { code: 0, stdout: JSON.stringify(args.includes("time")
      ? { time: {}, versions: [] } : { dependencies: { child: "^1.0.0" } }) }
  })
  assert.deepEqual(await metadata("foo", ["dependencies", "optionalDependencies"]),
    { dependencies: { child: "^1.0.0" } })
  assert.deepEqual(await metadata("foo"), { time: {}, versions: [] })
  await metadata("foo", ["dependencies", "optionalDependencies"])
  assert.equal(calls.length, 2)
})

const issue28Root = { entry: "minimatch@11.0.25", package: "minimatch", version: "11.0.25",
  advisories: ["GHSA-p9q2-3w37-w9wr"], publishedAt: Date.parse("2026-12-25T21:29:13.651Z"), expiresOn: "2027-01-02" }
const issue28Child = "@isaacs/nonrecursive-glob-match@1.1.13"
const childPublishedAt = Date.parse("2026-12-25T17:58:56.614Z")
const secondRoot = { ...issue28Root, entry: "@scope/other@2.1.0", package: "@scope/other", version: "2.1.0",
  advisories: ["GHSA-other"] }
const baseResolution = [{ packages: { "pnpm@12.30.1": {} } }, {
  packages: { "minimatch@11.0.10": {}, "@scope/other@2.0.0": {}, "existing@1.0.0": {} },
}]
const locksFor = (packages, snapshots) => [baseResolution[0], {
  packages: Object.fromEntries(packages.map(entry => [entry, {}])), snapshots,
}]
const rootSnapshot = issue28Root.entry + "(peer@1.0.0)"
const childSnapshot = issue28Child + "(peer@1.0.0)"
const firstResolution = locksFor([issue28Root.entry, childSnapshot, "bridge@1.0.0", "unrelated@2.0.0",
  "already-excluded@1.0.0", "existing@1.0.0", "mature@1.0.0"], {
  [rootSnapshot]: { dependencies: { mature: "1.0.0" }, optionalDependencies: { bridge: "1.0.0" } },
  "bridge@1.0.0": { dependencies: { alias: childSnapshot, "already-excluded": "1.0.0", existing: "1.0.0" } },
  [childSnapshot]: { dependencies: { minimatch: "11.0.25(peer@1.0.0)" } },
})
const cutoff = Date.parse("2026-12-24T00:00:00Z")
const transitiveInput = {
  roots: [issue28Root], baseLock: baseResolution, cutoff, minimumReleaseAge: 10080,
  existingExcludes: ["already-excluded@1.0.0"],
  publishedAt: async entry => entry === "bridge@1.0.0" || entry === "mature@1.0.0" ? cutoff : childPublishedAt,
  findings: new Map([
    ["minimatch", [{ locked: ["11.0.10"], affects: version => version === "11.0.10" }]],
    ["@scope/other", [{ locked: ["2.0.0"], affects: version => version === "2.0.0" }]],
  ]),
}
const childException = {
  entry: issue28Child, package: "@isaacs/nonrecursive-glob-match", version: "1.1.13", publishedAt: childPublishedAt,
  expiresOn: "2027-01-02", requiredBy: [issue28Root.entry], advisories: issue28Root.advisories,
}

test("realistic Issue #28 graph selects the new immature scoped alias through an optional edge and terminates a cycle", async () => {
  const calls = []
  const result = await depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput,
    simulate: async (root, options) => {
      calls.push(options)
      assert.deepEqual(root.lockedVersions, ["11.0.10"])
      return { ok: true, lock: firstResolution }
    },
  })
  assert.deepEqual(calls, [
    { excludes: [issue28Root.entry], strict: false },
    { excludes: [issue28Root.entry, issue28Child], strict: true },
  ])
  assert.deepEqual(result, { releaseAgeExceptions: [childException, issue28Root], blockedReleaseAgeExceptions: [] })
})

test("root and scoped transitive exception expire independently", async () => {
  const metadata = async name => ({ time: name === issue28Root.package
    ? { [issue28Root.version]: new Date(issue28Root.publishedAt).toISOString() }
    : { [childException.version]: new Date(childPublishedAt).toISOString() } })
  assert.deepEqual(await expiredExcludes([issue28Root.entry, issue28Child], metadata, childPublishedAt), [issue28Child])
  assert.deepEqual(await expiredExcludes([issue28Root.entry, issue28Child], metadata, issue28Root.publishedAt),
    [issue28Root.entry, issue28Child])
})

const success = (lock = firstResolution) => ({ ok: true, lock })
const failed = { ok: false, reason: "resolution-failed" }
const retainsOld = locksFor([issue28Root.entry, "minimatch@11.0.10"], {})
for (const [name, first, strict, extra, reason] of [
  ["non-strict no matching version", failed, null, new Map(), "resolution-failed"],
  ["strict resolution rejects the candidate", success(), failed, new Map(), "strict-mismatch"],
  ["strict result has the same packages but a different graph", success(),
    success(locksFor(Object.keys(firstResolution[1].packages), {})), new Map(), "strict-mismatch"],
  ["exact vulnerable version remains", success(retainsOld), success(retainsOld), new Map(), "fix-not-applied"],
  ["new unrelated package is affected", success(), success(),
    new Map([["unrelated", [{ locked: ["1.0.0"], affects: version => version === "2.0.0" }]]]), "vulnerable-dependency"],
]) {
  test(`release-age resolution blocks the root when ${name}`, async () => {
    let calls = 0
    const result = await depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput,
      findings: new Map([...transitiveInput.findings, ...extra]),
      simulate: async (_root, { strict: isStrict }) => {
        calls++
        return isStrict ? strict : first
      },
    })
    assert.equal(calls, strict ? 2 : 1)
    assert.deepEqual(result, { releaseAgeExceptions: [], blockedReleaseAgeExceptions: [
      { entry: issue28Root.entry, advisories: issue28Root.advisories, reason },
    ] })
  })
}

test("an unexpected simulation error aborts the report", async () => {
  const error = new Error("network unavailable")
  await assert.rejects(depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput,
    simulate: async () => { throw error },
  }), error)
})

test("shared transitive exceptions merge independently of root order and isolate blocked roots", async () => {
  const exclusive = "exclusive@1.0.0"
  const otherResolution = locksFor([secondRoot.entry, issue28Child, exclusive], {
    [secondRoot.entry]: { optionalDependencies: { glob: "npm:" + issue28Child, exclusive: "1.0.0" } },
  })
  for (const blockOther of [false, true]) {
    const simulate = async (root, options) => {
      if (root.entry === issue28Root.entry) {
        assert.deepEqual(options.excludes, [root.entry, ...(options.strict ? [issue28Child] : [])])
        return success()
      }
      assert.deepEqual(options.excludes, [root.entry, ...(options.strict ? [issue28Child, exclusive] : [])])
      return blockOther && options.strict ? failed : success(otherResolution)
    }
    const results = await Promise.all([[issue28Root, secondRoot], [secondRoot, issue28Root]].map(roots =>
      depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput, roots, simulate })))
    assert.deepEqual(...results)
    const { releaseAgeExceptions: exceptions, blockedReleaseAgeExceptions: blocked } = results[0]
    assert.deepEqual(exceptions[0], blockOther ? childException : {
      ...childException, requiredBy: [secondRoot.entry, issue28Root.entry],
      advisories: [...secondRoot.advisories, ...issue28Root.advisories],
    })
    assert.equal(exceptions.some(item => item.entry === exclusive), !blockOther)
    assert.equal(blocked.length, Number(blockOther))
  }
})

test("a blocked root remains an exception when required by a successful root", async () => {
  const resolution = locksFor([issue28Root.entry, secondRoot.entry], {
    [issue28Root.entry]: { dependencies: { "@scope/other": secondRoot.version } },
    [secondRoot.entry]: {},
  })
  const simulate = async root => root.entry === secondRoot.entry ? failed : success(resolution)
  const expected = {
    releaseAgeExceptions: [{
      ...secondRoot, publishedAt: childPublishedAt, requiredBy: [issue28Root.entry], advisories: issue28Root.advisories,
    }, issue28Root],
    blockedReleaseAgeExceptions: [{ entry: secondRoot.entry, advisories: secondRoot.advisories, reason: "resolution-failed" }],
  }
  for (const roots of [[issue28Root, secondRoot], [secondRoot, issue28Root]]) {
    assert.deepEqual(await depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput, roots, simulate }), expected)
  }
})

test("override targets only locked affected versions older than the root in its major", async () => {
  const versions = ["10.0.0", "11.0.10", "11.0.12", "11.0.25", "11.0.26", "12.0.0"]
  const baseLock = locksFor(versions.map(version => `minimatch@${version}`), {})
  const resolution = locksFor(versions.filter(version => version !== "11.0.10").map(version => `minimatch@${version}`), {})
  const findings = new Map([["minimatch", [
    { locked: [...versions, "11.0.11", "invalid"], affects: version => version !== "11.0.12" },
    { locked: ["11.0.10"], affects: () => true },
    { locked: [], affects: version => version === "11.0.12" },
  ]]])
  const seen = []
  const result = await depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput, baseLock, findings,
    simulate: async root => {
      seen.push(root.lockedVersions)
      return success(resolution)
    },
  })
  assert.deepEqual(seen, [["11.0.10"], ["11.0.10"]])
  assert.deepEqual(result, { releaseAgeExceptions: [issue28Root], blockedReleaseAgeExceptions: [] })
})

test("a root without an eligible locked override target is blocked before simulation", async () => {
  const findings = new Map([["minimatch", [{ locked: ["11.0.10"], affects: () => false }]]])
  const result = await depsReport.transitiveReleaseAgeExceptions({ ...transitiveInput, findings,
    simulate: () => assert.fail("unexpected override resolution"),
  })
  assert.deepEqual(result, { releaseAgeExceptions: [], blockedReleaseAgeExceptions: [
    { entry: issue28Root.entry, advisories: issue28Root.advisories, reason: "resolution-failed" },
  ] })
})

test("pnpm bootstrap exception does not use workspace override simulation", async () => {
  const root = { ...issue28Root, entry: "pnpm@12.30.2", package: "pnpm", version: "12.30.2" }
  assert.deepEqual(await depsReport.transitiveReleaseAgeExceptions({
    ...transitiveInput, roots: [root], simulate: () => assert.fail("unexpected override resolution"),
  }), { releaseAgeExceptions: [root], blockedReleaseAgeExceptions: [] })
})

const gitResolutionArgs = ["ls-files", "-z", "--", "pnpm-workspace.yaml", "pnpm-lock.yaml", "package.json",
  "apps/*/package.json", "packages/*/package.json", "e2e/package.json"]
const installResolutionArgs = ["install", "--ignore-scripts", "--ignore-pnpmfile", "--lockfile-only"]

test("resolution copies only tracked manifests and restarts with the unmodified lock in both passes", async t => {
  const { cwd } = await stageFixture(t, {
    "pnpm-workspace.yaml": workspace + 'overrides: { "old@1.0.0": "1.0.1" }\n',
    "apps/web/package.json": '{"name":"web"}',
  })
  await writeFile(join(cwd, "apps/web/.env"), "unused fixture")
  const root = { ...issue28Root, lockedVersions: ["11.0.10", "11.0.12"] }
  const directories = []
  for (const strict of [false, true]) {
    const command = async (program, args, directory) => {
      if (program === "git") {
        assert.equal(directory, cwd)
        assert.deepEqual(args, gitResolutionArgs)
        return { code: 0, stdout: execFileSync(program, args, { cwd, encoding: "utf8" }) }
      }
      assert.equal(program, "pnpm")
      assert.deepEqual(args, installResolutionArgs)
      assert.equal(await readFile(join(directory, "pnpm-lock.yaml"), "utf8"), lock)
      assert.equal(await readFile(join(directory, "apps/web/package.json"), "utf8"), '{"name":"web"}')
      await assert.rejects(readFile(join(directory, "apps/web/.env")), { code: "ENOENT" })
      await assert.rejects(readFile(join(directory, "README.md")), { code: "ENOENT" })
      const settings = parse(await readFile(join(directory, "pnpm-workspace.yaml"), "utf8"))
      assert.equal(settings.minimumReleaseAgeStrict, strict)
      assert.deepEqual(settings.minimumReleaseAgeExclude, ["foo@1.0.0", root.entry])
      assert.deepEqual(settings.overrides, { "old@1.0.0": "1.0.1", "minimatch@11.0.10 || 11.0.12": root.version })
      directories.push(directory)
      await writeFile(join(directory, "pnpm-lock.yaml"), lock.replace("{}", "{changed: {}}"))
      return { code: 0 }
    }
    assert.deepEqual(await depsReport.simulateResolution(root, {
      excludes: ["foo@1.0.0", root.entry], strict,
    }, { cwd, command }), { ok: true, lock: [{ lockfileVersion: "9.0", packages: { changed: {} } }] })
  }
  assert.notEqual(...directories)
  for (const directory of directories) await assert.rejects(readFile(join(directory, "pnpm-lock.yaml")), { code: "ENOENT" })
  assert.equal(await readFile(join(cwd, "pnpm-lock.yaml"), "utf8"), lock)

  const pnpm = await depsReport.simulateResolution({ ...root, package: "pnpm" },
    { excludes: [], strict: true }, { cwd, command: () => assert.fail("unexpected command for pnpm bootstrap") })
  assert.deepEqual(pnpm, { ok: true, lock: [parse(lock)] })
})

test("simulation distinguishes matching-version errors from operational failures and cleans up both", async t => {
  const { cwd } = await stageFixture(t)
  const root = { ...issue28Root, lockedVersions: ["11.0.10"] }
  for (const code of ["ERR_PNPM_NO_MATCHING_VERSION", "ERR_PNPM_NO_MATURE_MATCHING_VERSION", "ECONNRESET"]) {
    let directory
    const simulate = depsReport.simulateResolution(root, { excludes: [root.entry], strict: true }, {
      cwd, command: async (program, args, temp) => {
        if (program === "git") return { code: 0, stdout: execFileSync(program, args, { cwd, encoding: "utf8" }) }
        directory = temp
        return { code: 1, stdout: "", stderr: code }
      },
    })
    if (code === "ECONNRESET") await assert.rejects(simulate, /pnpm lockfile simulation failed/)
    else assert.deepEqual(await simulate, failed)
    await assert.rejects(readFile(join(directory, "pnpm-lock.yaml")), { code: "ENOENT" })
  }
})

const transitiveComment = "  # GHSA-p9q2-3w37-w9wr（minimatch@11.0.25 の依存）。2027-01-02 に待機期間が満了する。\n"
const transitiveItem = `  - '${issue28Child}'\n`
const rootItem = `  # GHSA-p9q2-3w37-w9wr。2027-01-02 に待機期間が満了する。\n  - ${issue28Root.entry}\n`
const reachableLock = stringify({ lockfileVersion: "9.0",
  packages: { [issue28Root.entry]: {}, [issue28Child]: {}, [secondRoot.entry]: {} },
  snapshots: {
    [rootSnapshot]: { optionalDependencies: { alias: childSnapshot } },
    [childSnapshot]: {},
    [secondRoot.entry]: {},
  },
})

for (const [name, initialItems, newItems, requiredBy, error] of [
  ["a new root exclusion", "", rootItem, [issue28Root.entry]],
  ["an existing root exclusion", rootItem, "", [issue28Root.entry]],
  ["a root with no exclusion", "", "", [secondRoot.entry, issue28Root.entry]],
  ["an unreachable root", "", "", [secondRoot.entry], /not reachable from its root/],
  ["a root absent from the package records", "", "", [issue28Root.entry], /not reachable from its root/],
  ["an empty requiredBy", "", "", [], /Invalid transitive .* requiredBy/],
  ["a range in requiredBy", "", "", ["minimatch@^11.0.25"], /Invalid transitive .* requiredBy/],
  ["a scalar requiredBy", "", "", issue28Root.entry, /Invalid transitive .* requiredBy/],
]) {
  test(`stage validates transitive exceptions with ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, { "pnpm-workspace.yaml": workspace.replace(oldItem, oldItem + initialItems) })
    const document = parse(reachableLock)
    if (name === "a root absent from the package records") delete document.packages[issue28Root.entry]
    await stage("pnpm-lock.yaml", stringify(document))
    await stage("pnpm-workspace.yaml", workspace.replace(oldItem,
      oldItem + initialItems + newItems + transitiveComment + transitiveItem))
    const child = { ...childException, requiredBy }
    const validate = validateStage(cwd, { releaseAgeExceptions: [issue28Root, child] })
    if (error) await assert.rejects(validate, error)
    else assert.deepEqual(await validate, newItems ? [issue28Root, child] : [child])
  })
}

test("residual advisories match exact versions across all lock documents, deduplicate aliases and skip audit info", () => {
  const report = {
    osv: { results: [{ packages: [
      { package: { ...pkg, version: "1.0.0" }, vulnerabilities: [{ id: "OSV-1", aliases: ["GHSA-1"] }] },
      { package: { ...pkg, version: "1.0.1" }, vulnerabilities: [{ id: "OSV-older" }] },
      { package: { name: "pnpm", ecosystem: "npm", version: oldPnpm }, vulnerabilities: [{ id: "OSV-pnpm" }] },
      { package: { name: "pnpm", ecosystem: "Other", version: oldPnpm }, vulnerabilities: [{ id: "ignored" }] },
    ] }] },
    audit: [auditFinding, { ...auditFinding, github_advisory_id: "GHSA-info", severity: "info" }],
  }
  const bootstrap = parse(pnpmDocument(oldPnpm))
  const packages = { [`${pkg.name}@1.0.0(peer@2.0.0)`]: {} }
  assert.deepEqual(depsReport.unresolvedAdvisories(report, [bootstrap, { packages }]), [
    { package: pkg.name, version: "1.0.0", advisory: "GHSA-1" },
    { package: "pnpm", version: oldPnpm, advisory: "OSV-pnpm" },
  ])
  assert.deepEqual(depsReport.unresolvedAdvisories(report, [
    parse(pnpmDocument(newPnpm)), { packages: { [`${pkg.name}@1.0.3`]: {} } },
  ]), [])
})

const cliReport = { osv: { results: [] }, audit: [auditFinding] }
const sec = { kind: "security", package: pkg.name, advisory: "GHSA-1" }
const vulnerableLock = stringify({ lockfileVersion: "9.0", packages: { [`${pkg.name}@1.0.0`]: {} } })
const fixedLock = stringify({ lockfileVersion: "9.0", packages: { [`${pkg.name}@1.0.3`]: {} } })
for (const [name, initial, patch, decision, issues, expected] of [
  ["pass when fixed", vulnerableLock, fixedLock, "pr", [], "pass"],
  ["no_change for an empty PR diff", fixedLock, null, "pr", [], "no_change"],
  ["no_change for issue-only despite an issue spec", fixedLock, null, "issue", [sec], "no_change"],
  ["no_change for a clean index", fixedLock, null, "no_change", [], "no_change"],
  ["blocked with matching issue and candidate diff", vulnerableLock, vulnerableLock + "snapshots: {}\n",
    "pr_and_issue", [sec], "blocked"],
  ["blocked with matching issue and unchanged index", vulnerableLock, null, "issue", [sec], "blocked"],
  ["failure if a PR leaves an advisory", vulnerableLock, null, "pr", [], "Missing security issue"],
  ["failure if no_change leaves an advisory", vulnerableLock, null, "no_change", [], "Missing security issue"],
  ["failure for a package-only match", vulnerableLock, null, "issue", [{ ...sec, advisory: "GHSA-other" }], "Missing security issue"],
  ["failure if advisory matches but package differs", vulnerableLock, null, "issue",
    [{ ...sec, package: "other" }], "Missing security issue"],
  ["failure for the blocked issue kind", vulnerableLock, null, "issue", [{ ...sec, kind: "blocked" }], "Missing security issue"],
  ["failure for malformed decision", fixedLock, null, "unexpected", [], "Invalid dependency decision"],
]) {
  test(`validate-stage CLI: ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t, { "pnpm-lock.yaml": initial })
    if (patch) await stage("pnpm-lock.yaml", patch)
    await writeFile(join(cwd, "pnpm-lock.yaml"), lock)
    await writeFile(join(cwd, "report.json"), JSON.stringify(cliReport))
    await writeFile(join(cwd, "decision.json"), JSON.stringify({ decision, issues }))
    const out = join(cwd, "github-output")
    const runCli = (...args) => execFileSync(process.execPath, [cli, "validate-stage", "--report", "report.json", ...args],
      { cwd, env: { ...process.env, GITHUB_OUTPUT: out }, stdio: "pipe" })
    assert.throws(() => runCli(), { status: 2 })
    if (["pass", "blocked", "no_change"].includes(expected)) {
      runCli("--decision", "decision.json")
      assert.equal(await readFile(out, "utf8"), `gate=${expected}\nrelease_age_exceptions=[]\n`)
    } else {
      assert.throws(() => runCli("--decision", "decision.json"), error =>
        error.status === 2 && String(error.stderr).includes(expected))
      await assert.rejects(readFile(out), { code: "ENOENT" })
    }
  })
}

async function workflowStep(job, id) {
  const yaml = await readFile(new URL("../.github/workflows/daily-deps.yml", import.meta.url), "utf8")
  return parse(yaml).jobs[job].steps.find(step => step.id === id).run
}

test("publish result gives a blocked gate priority over PR and issue actions", async t => {
  const { cwd } = await stageFixture(t)
  const step = await workflowStep("publish", "result")
  for (const [GATE, PR_ACTION, ISSUE_CREATED, expected] of [
    ["blocked", "pr_created", "true", "blocked"],
    ["blocked", "", "false", "blocked"],
    ["pass", "pr_created", "true", "pr_and_issue_created"],
    ["pass", "pr_updated", "false", "pr_updated"],
    ["no_change", "", "true", "issue_created"],
    ["no_change", "", "false", "no_change"],
  ]) {
    const output = join(cwd, "output")
    await writeFile(output, "")
    execFileSync("bash", ["-eu", "-o", "pipefail", "-c", step],
      { cwd, env: { ...process.env, GITHUB_OUTPUT: output, GATE, PR_ACTION, ISSUE_CREATED } })
    assert.equal(await readFile(output, "utf8"), `action=${expected}\n`)
  }
})

test("stage gate validates the report hash, optional patch and single-source CLI outputs", async t => {
  const { cwd } = await stageFixture(t)
  const step = await workflowStep("stage", "gate")
  await mkdir(join(cwd, "deps-report"))
  await mkdir(join(cwd, "deps-candidate"))
  await writeFile(join(cwd, "deps-report/report.json"), "{}")
  const hash = createHash("sha256").update("{}").digest("hex")
  for (const [program, body] of [
    ["git", `[[ "$*" == "apply --cached $RUNNER_TEMP/deps-candidate/candidate.patch" ]] || exit 2
printf '%s\\n' git >> "$CALLS"
exit "$APPLY_STATUS"`],
    ["node", `[[ "$*" == "scripts/deps-report.mjs validate-stage --report $RUNNER_TEMP/deps-report/report.json --decision $RUNNER_TEMP/deps-candidate/decision.json" ]] || exit 2
printf '%s\\n' node >> "$CALLS"
[[ -n "$CLI_GATE" ]] || exit 2
printf 'gate=%s\\nrelease_age_exceptions=[]\\n' "$CLI_GATE" >> "$GITHUB_OUTPUT"`],
  ]) {
    await writeFile(join(cwd, program), "#!/bin/bash\n" + body, { mode: 0o755 })
  }
  for (const [REPORT_SHA256, PATCH_PRESENT, APPLY_STATUS, CLI_GATE, expected, calls] of [
    [hash, "", "0", "no_change", "no_change", "node\n"],
    [hash, "", "0", "blocked", "blocked", "node\n"],
    [hash, "true", "0", "pass", "pass", "git\nnode\n"],
    [hash, "true", "0", "blocked", "blocked", "git\nnode\n"],
    [hash, "true", "0", "", "fail", "git\nnode\n"],
    [hash, "true", "1", "pass", "fail", "git\n"],
    ["f".repeat(64), "true", "0", "pass", "fail", ""],
    ["invalid", "", "0", "no_change", "fail", ""],
  ]) {
    const out = join(cwd, "output")
    const trace = join(cwd, "calls")
    await writeFile(out, "")
    await writeFile(trace, "")
    const execute = () => execFileSync("bash", ["-eu", "-o", "pipefail", "-c", step], { cwd, stdio: "pipe",
      env: { ...process.env, PATH: `${cwd}:${process.env.PATH}`, GITHUB_OUTPUT: out, RUNNER_TEMP: cwd,
        CALLS: trace, REPORT_SHA256, PATCH_PRESENT, APPLY_STATUS, CLI_GATE },
    })
    if (expected === "fail") assert.throws(execute, { status: 1 })
    else execute()
    assert.equal(await readFile(trace, "utf8"), calls)
    assert.equal(await readFile(out, "utf8"), `gate=${expected}\n` +
      (expected === "fail" ? "" : "release_age_exceptions=[]\n"))
  }
})
