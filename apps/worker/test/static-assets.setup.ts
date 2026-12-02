import { readFile, readdir } from "node:fs/promises"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import type { TestProject } from "vitest/node"

export default async function setup(project: TestProject) {
  const dist = new URL("../../web/dist/", import.meta.url)
  project.provide("staticHeaders", await readFile(new URL("_headers", dist), "utf8"))
  const entries = await readdir(dist, { recursive: true, withFileTypes: true })
  const files = await Promise.all(entries.filter(entry => entry.isFile()).map(async entry => {
    const bytes = await readFile(join(entry.parentPath, entry.name))
    return bytes.includes("local-mock") ? relative(fileURLToPath(dist), join(entry.parentPath, entry.name)) : undefined
  }))
  project.provide("mockAssets", files.filter(file => file !== undefined))
}
