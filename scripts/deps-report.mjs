import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { appendFile, readFile, writeFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"
import { promisify, isDeepStrictEqual } from "node:util"
import { setTimeout } from "node:timers/promises"
import semver from "semver"
import { isScalar, isSeq, parse, parseAllDocuments, parseDocument } from "yaml"

const exec = promisify(execFile)
const record = value => value !== null && typeof value === "object" && !Array.isArray(value)
const minutes = 60_000
const npmName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const advisoryId = /^[A-Za-z0-9_-]+$/
const jstDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo" })

function osvRangeAffects(version, range) {
  if (!["SEMVER", "ECOSYSTEM"].includes(range?.type) ||
      !Array.isArray(range.events) || !range.events.length) return true
  let start
  let previous
  let affected = false
  for (const event of range.events) {
    if (!record(event) || Object.keys(event).length !== 1) return true
    const [[kind, boundary]] = Object.entries(event)
    const initial = kind === "introduced" && boundary === "0" && previous === undefined
    if ((!initial && !semver.valid(boundary)) ||
        (previous !== undefined && previous !== "0" && !semver.gt(boundary, previous))) return true
    if (kind === "introduced" && start === undefined) {
      start = boundary
    } else if (start !== undefined && ["fixed", "last_affected"].includes(kind)) {
      affected ||= (start === "0" || semver.gte(version, start)) &&
        (kind === "fixed" ? semver.lt(version, boundary) : semver.lte(version, boundary))
      start = undefined
    } else {
      return true
    }
    previous = boundary
  }
  return affected || (start !== undefined && (start === "0" || semver.gte(version, start)))
}

export function osvAffects(version, affected) {
  if (!semver.valid(version) || !Array.isArray(affected) || !affected.length) return true
  return affected.some(item => {
    if (!record(item)) return true
    const { versions = [], ranges = [] } = item
    if (!Array.isArray(versions) || !Array.isArray(ranges) || (!versions.length && !ranges.length)) return true
    return versions.some(listed => !semver.valid(listed) || semver.eq(listed, version)) ||
      ranges.some(range => osvRangeAffects(version, range))
  })
}

function releaseAgeFindings(osv, audit) {
  const packages = new Map()
  function add(name, finding) {
    if (typeof name !== "string" || !npmName.test(name)) return
    if (!packages.has(name)) packages.set(name, [])
    packages.get(name).push(finding)
  }
  for (const result of osv?.results ?? []) {
    for (const { package: pkg, vulnerabilities } of result.packages ?? []) {
      if (pkg?.ecosystem !== "npm") continue
      for (const vulnerability of vulnerabilities ?? []) {
        const affected = Array.isArray(vulnerability.affected) ? vulnerability.affected
          .filter(item => item?.package?.name === pkg.name && item.package.ecosystem === "npm") : []
        const fixed = affected.flatMap(item => Array.isArray(item.ranges) ? item.ranges : [])
          .filter(range => ["SEMVER", "ECOSYSTEM"].includes(range?.type) && Array.isArray(range.events))
          .flatMap(range => range.events.map(event => event?.fixed))
        add(pkg.name, { id: vulnerability.id, locked: [pkg.version],
          affects: version => osvAffects(version, affected), fixes: version => fixed.includes(version) })
      }
    }
  }
  for (const advisory of Object.values(audit?.advisories ?? audit ?? {})) {
    if (!record(advisory)) continue
    const vulnerable = typeof advisory.vulnerable_versions === "string"
      ? semver.validRange(advisory.vulnerable_versions) : null
    const patchedRange = typeof advisory.patched_versions === "string" ? advisory.patched_versions.trim() : ""
    const patched = patchedRange && patchedRange !== "<0.0.0" ? semver.validRange(patchedRange) : null
    add(advisory.module_name, {
      id: advisory.github_advisory_id || (advisory.id == null ? "" : String(advisory.id)),
      locked: Array.isArray(advisory.findings) ? advisory.findings.map(finding => finding?.version) : [],
      affects: version => !vulnerable || semver.satisfies(version, vulnerable),
      fixes: version => Boolean(patched && semver.satisfies(version, patched)),
    })
  }
  return packages
}

export function releaseAgeExceptions({ osv, audit, metadata, now, minimumReleaseAge, existingExcludes = [] }) {
  const age = minimumReleaseAge * minutes
  const cutoff = now - age
  const excluded = new Set(existingExcludes)
  const exceptions = []
  for (const [name, findings] of releaseAgeFindings(osv, audit)) {
    const data = metadata.get(name)
    if (!data) continue
    const vulnerable = findings.map(finding => ({ ...finding, locked: finding.locked
      .filter(version => semver.valid(version) && finding.affects(version)) }))
    const resolvedMajors = new Set()
    const exceptionsByMajor = new Map()
    const versions = semver.sort(data.versions.filter(version =>
      semver.valid(version) === version && !semver.prerelease(version)))
    for (const version of versions) {
      const entry = `${name}@${version}`
      const major = semver.major(version)
      const publishedAt = Date.parse(data.time[version])
      if (resolvedMajors.has(major) || !Number.isFinite(publishedAt) || publishedAt > now) continue
      const eligibleWithoutNewException = publishedAt <= cutoff || excluded.has(entry)
      if (!eligibleWithoutNewException && exceptionsByMajor.has(major)) continue
      const resolved = vulnerable.filter(finding => finding.locked.some(locked =>
        semver.major(locked) === major && semver.gt(version, locked)))
      if (!resolved.some(finding => finding.fixes(version)) ||
          findings.some(finding => finding.affects(version))) continue
      if (eligibleWithoutNewException) {
        resolvedMajors.add(major)
        exceptionsByMajor.delete(major)
        continue
      }
      if (resolved.some(({ id }) => typeof id !== "string" || !advisoryId.test(id))) continue
      const advisories = [...new Set(resolved.map(({ id }) => id))].sort()
      exceptionsByMajor.set(major, { entry, package: name, version, advisories, publishedAt,
        expiresOn: jstDate.format(publishedAt + age) })
    }
    exceptions.push(...exceptionsByMajor.values())
  }
  return exceptions.sort((a, b) => a.entry < b.entry ? -1 : Number(a.entry > b.entry))
}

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
  const now = Date.now()
  const minimumReleaseAge = workspace.minimumReleaseAge
  const cutoff = now - minimumReleaseAge * minutes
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
  const existingExcludes = workspace.minimumReleaseAgeExclude ?? []
  const excludes = await expiredExcludes(existingExcludes, metadata, cutoff)
  const overrides = await removableOverrides(workspace.overrides ?? {}, lock, metadata, cutoff)
  const advisoryMetadata = new Map()
  for (const [name, findings] of releaseAgeFindings(osv, auditResult.advisories)) {
    if (findings.some(finding => finding.locked.some(version => semver.valid(version)))) {
      advisoryMetadata.set(name, await metadata(name))
    }
  }
  const exceptions = releaseAgeExceptions({ osv, audit: auditResult.advisories, metadata: advisoryMetadata,
    now, minimumReleaseAge, existingExcludes })
  const outputs = {
    osv_count: osvCount,
    audit_count: auditResult.count,
    outdated_count: updates.length,
    needs_action: Boolean(osvCount || auditResult.count || updates.length || excludes.length || overrides.length),
  }
  const bytes = Buffer.from(JSON.stringify({
    ...outputs, osv, audit: auditResult.advisories, updates, expiredExcludes: excludes,
    removableOverrides: overrides, releaseAgeExceptions: exceptions,
  }, null, 2) + "\n")
  await writeFile(outputPath, bytes)
  if (process.env.GITHUB_OUTPUT) {
    const report_sha256 = createHash("sha256").update(bytes).digest("hex")
    await appendFile(process.env.GITHUB_OUTPUT,
      Object.entries({ ...outputs, report_sha256 }).map(([k, v]) => `${k}=${v}\n`).join(""))
  }
}

const allowedFile = /^(?:pnpm-workspace\.yaml|pnpm-lock\.yaml|THIRD_PARTY_LICENSES\.md|package\.json|(?:apps|packages)\/[^/]+\/package\.json|e2e\/package\.json)$/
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

function stablePnpmVersion(value) {
  const version = typeof value === "string" ? /^pnpm@(.+)$/.exec(value)?.[1] : undefined
  if (version && value === `pnpm@${version}` && semver.valid(version) === version &&
      !semver.prerelease(version)) return version
}

const lockPnpm = lock => lock?.importers?.["."]?.packageManagerDependencies?.pnpm

function approvedPnpmUpdate(before, after, report) {
  const current = stablePnpmVersion(before)
  const version = stablePnpmVersion(after)
  if (!current || !version || semver.major(current) !== semver.major(version) || !semver.gt(version, current)) {
    throw new Error("Candidate changed protected key: packageManager")
  }
  const normal = Array.isArray(report?.updates) && report.updates.some(update =>
    update?.name === "pnpm" && update.current === current && update.version === version && update.kind === "minor/patch")
  const exception = Array.isArray(report?.releaseAgeExceptions) && report.releaseAgeExceptions.some(item =>
    item?.package === "pnpm" && item.version === version)
  if (!normal && !exception) throw new Error("Candidate changed protected key: packageManager")
  return { current, version }
}

const pnpmExecutable = /^@pnpm\/exe\.[a-z0-9-]+$/

function validatePnpmLockDocument(before, after, { current, version }) {
  validateKeys(before, after, ["importers", "packages", "snapshots"])
  validateKeys(before.importers, after.importers, ["."])
  validateKeys(before.importers["."], after.importers["."], ["packageManagerDependencies"])
  validateKeys(before.importers["."].packageManagerDependencies,
    after.importers["."].packageManagerDependencies, ["pnpm"])
  validateKeys(lockPnpm(before), lockPnpm(after), ["specifier", "version"])
  if (lockPnpm(before).version !== current || lockPnpm(after).specifier !== version ||
      lockPnpm(after).version !== version) {
    throw new Error("Candidate pnpm update does not match the staged lockfile")
  }
  for (const section of ["packages", "snapshots"]) {
    if ([before[section], after[section]].some(entries => entries !== undefined && !record(entries))) {
      throw new Error("Expected a lockfile mapping")
    }
    const executables = entries => Object.keys(entries ?? {}).filter(key => pnpmExecutable.test(splitPackage(key)[0]))
    const expected = executables(before[section]).map(key => `${splitPackage(key)[0]}@${version}`)
    if (!isDeepStrictEqual(expected.sort(), executables(after[section]).sort()) ||
        Object.keys(after[section] ?? {}).some(key => splitPackage(key)[0] === "pnpm" && key !== `pnpm@${version}`)) {
      throw new Error("Candidate changed protected pnpm lockfile entries")
    }
    const remaining = (entries, allowedVersion) => Object.fromEntries(Object.entries(entries ?? {}).filter(([key]) => {
      const [name, locked] = splitPackage(key)
      return locked !== allowedVersion || (name !== "pnpm" && !pnpmExecutable.test(name))
    }))
    validateKeys(remaining(before[section], current), remaining(after[section], version), [])
  }
  const snapshot = after.snapshots?.[`pnpm@${version}`]
  for (const key of ["dependencies", "optionalDependencies"]) {
    if (snapshot && Object.hasOwn(snapshot, key) &&
        (!record(snapshot[key]) || Object.entries(snapshot[key]).some(([name, resolved]) =>
          !pnpmExecutable.test(name) || resolved !== version || !Object.hasOwn(after.packages ?? {}, `${name}@${version}`)))) {
      throw new Error("Candidate changed protected pnpm snapshot dependencies")
    }
  }
  rejectNewLockReferences(before, after)
}

function usesLockedVersion(lock, name, version) {
  const resolves = value => typeof value === "string" && lockVersion(value) === version
  return (name === "pnpm" && lockPnpm(lock)?.version === version) ||
    Object.values(lock.importers ?? {}).some(importer =>
    ["dependencies", "devDependencies", "optionalDependencies"]
      .some(key => resolves(importer[key]?.[name]?.version))) ||
    Object.entries(lock.snapshots ?? {}).some(([key, snapshot]) =>
      lockVersion(key) === `${name}@${version}` ||
      resolves(snapshot.dependencies?.[name]) || resolves(snapshot.optionalDependencies?.[name]))
}

function validateReleaseAgeExcludes(before, after, sequence, report, locks) {
  const excludes = Object.hasOwn(after, "minimumReleaseAgeExclude") ? after.minimumReleaseAgeExclude : []
  if (!Array.isArray(excludes) || excludes.some(entry => typeof entry !== "string") ||
      new Set(excludes).size !== excludes.length) {
    throw new Error("Invalid release-age exclusions")
  }
  const accepted = []
  for (const [index, entry] of excludes.entries()) {
    if ((before.minimumReleaseAgeExclude ?? []).includes(entry)) continue
    const [name, version] = splitPackage(entry)
    const candidates = report?.releaseAgeExceptions
    const candidate = Array.isArray(candidates) && candidates.find(item => item?.entry === entry)
    const item = isSeq(sequence) && !sequence.flow && sequence.items[index]
    if (!npmName.test(name) || !version || semver.valid(version) !== version || semver.prerelease(version) ||
        !candidate || candidate.package !== name || candidate.version !== version ||
        !Number.isFinite(candidate.publishedAt) ||
        typeof candidate.expiresOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(candidate.expiresOn) ||
        !Array.isArray(candidate.advisories) || !candidate.advisories.length ||
        !candidate.advisories.every(id => typeof id === "string" && advisoryId.test(id)) ||
        !isScalar(item) || item.value !== entry) {
      throw new Error("Candidate added an unauthorized release-age exclusion")
    }
    const lock = locks.at(-1)
    const uses = document => Object.hasOwn(document.packages ?? {}, entry) && usesLockedVersion(document, name, version)
    if (!uses(lock) && !(name === "pnpm" && locks.length > 1 && lockPnpm(locks[0])?.version === version && uses(locks[0]))) {
      throw new Error("Candidate release-age exclusion is not used in the staged lockfile")
    }
    const comment = index === 0 ? sequence.commentBefore ?? item.commentBefore : item.commentBefore
    const tokens = comment?.match(/[A-Za-z0-9_-]+/g) ?? []
    if (!tokens.includes(candidate.expiresOn) || !candidate.advisories.some(id => tokens.includes(id))) {
      throw new Error("Candidate release-age exclusion is missing the advisory or expiration comment")
    }
    accepted.push(candidate)
  }
  return accepted
}

export async function validateStage(cwd, report) {
  const git = async (...args) => {
    const result = await run("git", args, cwd)
    if (result.code !== 0) throw new Error("Could not inspect Git index")
    return result.stdout
  }
  const files = (await git("diff", "--cached", "--name-status", "-z", "--no-renames")).split("\0")
  files.pop()
  let accepted = []
  let pnpmUpdate
  let lockChange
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
      validateKeys(before, after, file === "package.json" ? [...dependencyKeys, "packageManager"] : dependencyKeys)
      if (file === "package.json" && !isDeepStrictEqual(before.packageManager, after.packageManager)) {
        pnpmUpdate = approvedPnpmUpdate(before.packageManager, after.packageManager, report)
      }
      for (const key of dependencyKeys) rejectNewReferences(before[key], after[key])
    }
    if (file === "pnpm-workspace.yaml") {
      const before = parse(beforeText)
      const document = parseDocument(afterText)
      if (document.errors.length) throw document.errors[0]
      const after = document.toJS()
      validateKeys(before, after, ["catalog", "catalogs", "overrides", "minimumReleaseAgeExclude"])
      const locks = lockDocuments(await git("show", ":pnpm-lock.yaml"))
      accepted = validateReleaseAgeExcludes(before, after, document.get("minimumReleaseAgeExclude", true), report, locks)
      rejectNewReferences(before, after)
    }
    if (file === "pnpm-lock.yaml") {
      const before = lockDocuments(beforeText)
      const after = lockDocuments(afterText)
      if (before.length !== after.length) throw new Error("Candidate changed protected lockfile documents")
      lockChange = { before, after }
      validateKeys(before.at(-1), after.at(-1), ["catalogs", "overrides", "importers", "packages", "snapshots"])
      rejectNewLockReferences(before.at(-1), after.at(-1))
    }
  }
  if (lockChange) {
    const { before, after } = lockChange
    for (let i = 0; i < before.length - 1; i++) {
      if (isDeepStrictEqual(before[i], after[i])) continue
      if (i !== 0 || !pnpmUpdate || !lockPnpm(before[i])) {
        throw new Error("Candidate changed protected lockfile documents")
      }
      validatePnpmLockDocument(before[i], after[i], pnpmUpdate)
    }
  }
  if (pnpmUpdate) {
    const locks = lockChange?.after ?? lockDocuments(await git("show", ":pnpm-lock.yaml"))
    for (const lock of [locks[0], locks.at(-1)]) {
      const dependencies = lock?.importers?.["."]?.packageManagerDependencies
      if (Object.hasOwn(dependencies ?? {}, "pnpm") && dependencies.pnpm?.version !== pnpmUpdate.version) {
        throw new Error("Candidate pnpm update does not match the staged lockfile")
      }
    }
  }
  return accepted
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
  if (args[0] === "validate-stage" && (args.length === 1 || (args.length === 3 && args[1] === "--report"))) {
    const report = args.length === 3 ? JSON.parse(await readFile(args[2], "utf8")) : undefined
    const accepted = await validateStage(undefined, report)
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(process.env.GITHUB_OUTPUT, `release_age_exceptions=${JSON.stringify(accepted)}\n`)
    }
    return 0
  }
  throw new Error("Usage: deps-report.mjs audit | report --osv <path> --out <path> | validate-stage [--report <path>]")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2))
  } catch (error) {
    process.stderr.write(`Dependency maintenance failed: ${error.message}\n`)
    process.exitCode = 2
  }
}
