import { readFile, readdir } from "node:fs/promises"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import type { TestProject } from "vitest/node"

export default async function setup(project: TestProject) {
  const dist = new URL("../../web/dist/", import.meta.url)
  project.provide("staticHeaders", await readFile(new URL("_headers", dist), "utf8"))
  const entries = await readdir(dist, { recursive: true, withFileTypes: true })
  const files = await Promise.all(entries.filter(entry => entry.isFile()).map(async entry => {
    const path = join(entry.parentPath, entry.name)
    const content = await readFile(path, "utf8")
    return /[123]x0{20}/.test(content) ? relative(fileURLToPath(dist), path) : undefined
  }))
  project.provide("assetsWithTestKeys", files.filter(file => file !== undefined))
}
