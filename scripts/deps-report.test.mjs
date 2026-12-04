import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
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
    assert.deepEqual(releaseAgeExceptions({ ...ageInput, existingExcludes: [`${pkg.name}@${version}`] }), [])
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

const exclusionComment = "  # OSV-1。2026-12-09 に待機期間が満了する。\n"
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
  const validate = () => execFileSync(process.execPath, [cli, "validate-stage", "--report", "report.json"],
    { cwd, env: { ...process.env, GITHUB_OUTPUT: output }, stdio: "pipe" })
  await writeFile(join(cwd, "report.json"), "{")
  assert.throws(validate, { status: 2 })
  await writeFile(join(cwd, "report.json"), JSON.stringify({
    releaseAgeExceptions: [candidate, { entry: "unused@1.0.0" }],
  }))
  validate()
  assert.equal(await readFile(output, "utf8"), `release_age_exceptions=${JSON.stringify([candidate])}\n`)
})

for (const [name, file, changed, error] of gateCases) {
  test(`stage gate: ${name}`, async t => {
    const { cwd, stage } = await stageFixture(t)
    await stage(file, changed)
    if (error) await assert.rejects(validateStage(cwd), error)
    else await validateStage(cwd)
  })
}
