import { execFile } from "node:child_process"
import { appendFile, readFile, writeFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { promisify, isDeepStrictEqual } from "node:util"
import { setTimeout } from "node:timers/promises"
import semver from "semver"
import { parse, parseAllDocuments } from "yaml"

const exec = promisify(execFile)
const record = value => value !== null && typeof value === "object" && !Array.isArray(value)
const minutes = 60_000

async function run(program, args, cwd) {
  try {
    const output = await exec(program, args, { cwd, maxBuffer: 32 * 1024 * 1024 })
    return { ...output, code: 0 }
  } catch (error) {
    if (typeof error.code !== "number") throw error
    return { stdout: error.stdout, stderr: error.stderr, code: error.code }
  }
}

export function parseOsv(text) {
  const { results } = JSON.parse(text)
  if (!Array.isArray(results)) throw new Error("Invalid OSV results")
  const ids = new Set()
  for (const result of results) {
    if (!Array.isArray(result?.packages)) throw new Error("Invalid OSV packages")
    for (const entry of result.packages) {
      if (!record(entry) || (Object.hasOwn(entry, "vulnerabilities") && !Array.isArray(entry.vulnerabilities))) {
        throw new Error("Invalid OSV package entry")
      }
      for (const vulnerability of entry.vulnerabilities ?? []) {
        if (typeof vulnerability?.id !== "string" || !vulnerability.id) {
          throw new Error("Invalid OSV vulnerability")
        }
        ids.add(vulnerability.id)
      }
    }
  }
  return ids.size
}

export function parseAudit(text) {
  const data = JSON.parse(text)
  const counts = data?.metadata?.vulnerabilities
  const severities = ["info", "low", "moderate", "high", "critical"]
  if (data?.error || !record(data?.advisories) ||
      !severities.every(level => Number.isSafeInteger(counts?.[level]) && counts[level] >= 0)) {
    throw new Error("Invalid pnpm audit response")
  }
  const count = severities.slice(1).reduce((sum, level) => sum + counts[level], 0)
  return { count, advisories: Object.values(data.advisories) }
}

export async function audit(command = run, sleep = setTimeout) {
  const transient = /\b(?:EAI_AGAIN|ENOTFOUND|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|ERR_PNPM_(?:AUDIT|FETCH)_(?:408|429|5\d\d))\b|\b(?:408|429|5\d\d)\s+(?:Request Timeout|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)/i
  for (let retry = 0; retry <= 3; retry++) {
    const result = await command("pnpm", ["audit", "--json"])
    try {
      const findings = parseAudit(result.stdout)
      if (result.code === 0 || (result.code === 1 && findings.count > 0)) return findings
    } catch {
      // Inspect the command output for transient failures before reporting an error.
    }
    if (retry === 3 || !transient.test(result.stdout + "\n" + result.stderr)) {
      throw new Error("pnpm audit query failed or returned invalid JSON")
    }
    await sleep(1000 * 2 ** retry)
  }
}

export function eligibleVersion(current, versions, time, cutoff) {
  if (!semver.valid(current)) return undefined
  const eligible = versions.filter(version => semver.valid(version) && !semver.prerelease(version) &&
    semver.gt(version, current) && Date.parse(time[version]) <= cutoff)
  const version = semver.rsort(eligible)[0]
  if (!version) return undefined
  return { version, kind: semver.major(version) > semver.major(current) ? "major" : "minor/patch" }
}

const splitPackage = value => {
  const separator = value.indexOf("@", 1)
  return separator < 0 ? [value] : [value.slice(0, separator), value.slice(separator + 1)]
}

export async function expiredExcludes(excludes, metadata, cutoff) {
  const expired = []
  for (const entry of excludes) {
    const [name, version] = splitPackage(entry)
    if (semver.valid(version) && Date.parse((await metadata(name)).time[version]) <= cutoff) {
      expired.push(entry)
    }
  }
  return expired
}

function lockDocuments(text) {
  return parseAllDocuments(text).map(document => {
    if (document.errors.length) throw document.errors[0]
    return document.toJS()
  })
}

const lockedDependency = (snapshot, name) => snapshot.dependencies?.[name] ?? snapshot.optionalDependencies?.[name]
const dependencyRange = (fields, name) => lockedDependency(fields, name) ?? fields.peerDependencies?.[name]
const lockVersion = version => version?.split("(")[0]

async function upstreamRanges(lock, name, version, metadata) {
  const ranges = []
  for (const [key, snapshot] of Object.entries(lock.snapshots ?? {})) {
    if (lockVersion(lockedDependency(snapshot, name)) !== version) continue
    const fields = await metadata(key.split("(")[0], ["dependencies", "optionalDependencies", "peerDependencies"])
    ranges.push(dependencyRange(fields, name))
  }
  return ranges
}

export async function removableOverrides(overrides, lock, metadata, cutoff) {
  const removable = []
  for (const [selector, fixed] of Object.entries(overrides)) {
    // The supported scoped selector syntax separates the parent with a single >.
    const match = /^([^<>]+)>(?![=])(.+)$/.exec(selector)
    if (!match || !semver.valid(fixed)) continue
    const [parent, parentRange] = splitPackage(match[1])
    const [child] = splitPackage(match[2])
    const snapshots = Object.entries(lock.snapshots ?? {})
      .filter(([key]) => splitPackage(key)[0] === parent)
      .map(([key, snapshot]) => ({ version: lockVersion(splitPackage(key)[1]), snapshot }))
      .filter(({ version }) => !parentRange || semver.satisfies(version, parentRange))
    if (!snapshots.length) {
      removable.push(selector)
      continue
    }
    let blocked = false
    for (const { version, snapshot } of snapshots) {
      if (lockVersion(lockedDependency(snapshot, child)) !== fixed) continue
      const fields = await metadata(`${parent}@${version}`, [
        "dependencies", "optionalDependencies", "peerDependencies",
      ])
      const range = dependencyRange(fields, child)
      if (!range || !semver.satisfies(fixed, range)) {
        const candidates = await metadata(parent)
        const upstream = await upstreamRanges(lock, parent, version, metadata)
        const sameMajor = candidates.versions.filter(candidate => semver.valid(candidate) &&
          semver.major(candidate) === semver.major(version) &&
          upstream.every(range => range && semver.satisfies(candidate, range)))
        const upgrade = eligibleVersion(version, sameMajor, candidates.time, cutoff)
        if (upgrade) {
          const next = await metadata(`${parent}@${upgrade.version}`, [
            "dependencies", "optionalDependencies", "peerDependencies",
          ])
          const nextRange = dependencyRange(next, child)
          if (!nextRange || semver.satisfies(fixed, nextRange)) continue
        }
        blocked = true
        break
      }
    }
    if (!blocked) removable.push(selector)
  }
  return removable
}

async function report(osvPath, outputPath) {
  const osv = JSON.parse(await readFile(osvPath, "utf8"))
  const osvCount = parseOsv(JSON.stringify(osv))
  if (process.env.OSV_OUTCOME && process.env.OSV_OUTCOME !== (osvCount ? "failure" : "success")) {
    throw new Error("OSV Scanner outcome does not match the report")
  }
  const workspace = parse(await readFile("pnpm-workspace.yaml", "utf8"))
  const lock = lockDocuments(await readFile("pnpm-lock.yaml", "utf8")).at(-1)
  if (!Number.isSafeInteger(workspace.minimumReleaseAge) || workspace.minimumReleaseAge < 0) {
    throw new Error("Invalid minimumReleaseAge")
  }
  const cutoff = Date.now() - workspace.minimumReleaseAge * minutes
  const auditResult = await audit()
  const pending = await run("pnpm", ["outdated", "-r", "--include-workspace-root", "--format", "json"])
  if (![0, 1].includes(pending.code)) throw new Error("pnpm outdated failed")
  const outdated = JSON.parse(pending.stdout)
  if (!record(outdated) || (pending.code === 1 && !Object.keys(outdated).length)) {
    throw new Error("Invalid pnpm outdated response")
  }
  const cache = new Map()
  async function metadata(name, fields = ["time", "versions"]) {
    if (!cache.has(name)) {
      const result = await run("pnpm", ["view", name, ...fields, "--json"])
      if (result.code !== 0) throw new Error("pnpm view failed")
      const data = JSON.parse(result.stdout || "{}")
      if (!record(data) || (fields.includes("time") && (!record(data.time) || !Array.isArray(data.versions)))) {
        throw new Error("Invalid pnpm view response")
      }
      cache.set(name, data)
    }
    return cache.get(name)
  }
  const updates = []
  for (const [name, entries] of Object.entries(outdated)) {
    const data = await metadata(name)
    for (const entry of [entries].flat()) {
      if (typeof entry?.current !== "string") throw new Error("Invalid outdated entry")
      const update = eligibleVersion(entry.current, data.versions, data.time, cutoff)
      if (update) updates.push({ name, current: entry.current, ...update,
        dependents: entry.dependentPackages?.map(pkg => pkg.name) })
    }
  }
  const excludes = await expiredExcludes(workspace.minimumReleaseAgeExclude ?? [], metadata, cutoff)
  const overrides = await removableOverrides(workspace.overrides ?? {}, lock, metadata, cutoff)
  const outputs = {
    osv_count: osvCount,
    audit_count: auditResult.count,
    outdated_count: updates.length,
    needs_action: Boolean(osvCount || auditResult.count || updates.length || excludes.length || overrides.length),
  }
  await writeFile(outputPath, JSON.stringify({
    ...outputs, osv, audit: auditResult.advisories, updates, expiredExcludes: excludes,
    removableOverrides: overrides,
  }, null, 2) + "\n")
  if (process.env.GITHUB_OUTPUT) {
    await appendFile(process.env.GITHUB_OUTPUT, Object.entries(outputs).map(([k, v]) => `${k}=${v}\n`).join(""))
  }
}

const allowedFile = /^(?:pnpm-workspace\.yaml|pnpm-lock\.yaml|THIRD_PARTY_LICENSES\.md|package\.json|(?:apps|packages|tools)\/[^/]+\/package\.json|e2e\/package\.json)$/
const dependencyKeys = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]
const nonRegistry = /(?:git\+|https?:\/\/|file:|git:|ssh:|link:|patch:|github:|gitlab:|bitbucket:)/i

function rejectNewReferences(before, after) {
  if (typeof after === "string" && nonRegistry.test(after) && before !== after) {
    throw new Error("Candidate introduces a non-registry reference")
  }
  if (after && typeof after === "object") {
    for (const [key, value] of Object.entries(after)) {
      if (nonRegistry.test(key) && !Object.hasOwn(before ?? {}, key)) {
        throw new Error("Candidate introduces a non-registry key")
      }
      rejectNewReferences(Object.hasOwn(before ?? {}, key) ? before[key] : undefined, value)
    }
  }
}

function rejectNewLockReferences(before, after) {
  for (const [key, value] of Object.entries(after)) {
    const previous = Object.hasOwn(before ?? {}, key) ? before[key] : undefined
    if (key === "resolution") {
      rejectNewReferences(previous, value)
      for (const field of ["tarball", "directory", "commit", "repo", "type"]) {
        if (Object.hasOwn(value ?? {}, field) && !isDeepStrictEqual(previous?.[field], value[field])) {
          throw new Error("Candidate introduces a non-registry resolution")
        }
      }
    } else if (key === "specifier" || key === "version") {
      rejectNewReferences(previous, value)
    } else if (record(value)) {
      rejectNewLockReferences(previous, value)
    }
  }
}

function validateKeys(before, after, editable) {
  if (!record(before) || !record(after)) throw new Error("Expected a configuration mapping")
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!editable.includes(key) && !isDeepStrictEqual(before[key], after[key])) {
      throw new Error(`Candidate changed protected key: ${key}`)
    }
  }
}

export async function validateStage(cwd) {
  const git = async (...args) => {
    const result = await run("git", args, cwd)
    if (result.code !== 0) throw new Error("Could not inspect Git index")
    return result.stdout
  }
  const files = (await git("diff", "--cached", "--name-status", "-z", "--no-renames")).split("\0")
  files.pop()
  for (let i = 0; i < files.length; i += 2) {
    const [status, file] = files.slice(i, i + 2)
    if (status !== "M" || !allowedFile.test(file)) throw new Error("Candidate contains a disallowed change")
    const stat = await git("diff", "--cached", "--raw", "--no-abbrev", "--", file)
    if (!/^:100(644|755) 100\1 /.test(stat)) throw new Error("Candidate changed a file mode")
    const numstat = await git("diff", "--cached", "--numstat", "--", file)
    const beforeText = await git("show", `HEAD:${file}`)
    const afterText = await git("show", `:${file}`)
    if (numstat.startsWith("-\t") || /[\0\uFFFD]/u.test(beforeText + afterText)) {
      throw new Error("Candidate contains a non-text file")
    }
    if (file.endsWith("package.json")) {
      const before = JSON.parse(beforeText)
      const after = JSON.parse(afterText)
      validateKeys(before, after, dependencyKeys)
      for (const key of dependencyKeys) rejectNewReferences(before[key], after[key])
    }
    if (file === "pnpm-workspace.yaml") {
      const before = parse(beforeText)
      const after = parse(afterText)
      validateKeys(before, after, ["catalog", "catalogs", "overrides", "minimumReleaseAgeExclude"])
      const excludes = Object.hasOwn(after, "minimumReleaseAgeExclude") ? after.minimumReleaseAgeExclude : []
      if (!Array.isArray(excludes) || excludes.some(entry => !(before.minimumReleaseAgeExclude ?? []).includes(entry))) {
        throw new Error("Candidate added a release-age exclusion")
      }
      rejectNewReferences(before, after)
    }
    if (file === "pnpm-lock.yaml") {
      const before = lockDocuments(beforeText)
      const after = lockDocuments(afterText)
      if (before.length !== after.length ||
          !isDeepStrictEqual(before.slice(0, -1), after.slice(0, -1))) {
        throw new Error("Candidate changed protected lockfile documents")
      }
      validateKeys(before.at(-1), after.at(-1), ["catalogs", "overrides", "importers", "packages", "snapshots"])
      rejectNewLockReferences(before.at(-1), after.at(-1))
    }
  }
}

async function main(args) {
  if (args[0] === "audit" && args.length === 1) {
    const { count } = await audit()
    process.stdout.write(`pnpm audit: ${count} advisories at low severity or higher\n`)
    return count > 0 ? 1 : 0
  }
  if (args[0] === "report" && args.length === 5 && args[1] === "--osv" && args[3] === "--out") {
    await report(args[2], args[4])
    return 0
  }
  if (args[0] === "validate-stage" && args.length === 1) {
    await validateStage()
    return 0
  }
  throw new Error("Usage: deps-report.mjs audit | report --osv <path> --out <path> | validate-stage")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`Dependency maintenance failed: ${error.message}\n`)
    process.exitCode = 2
  }
}
