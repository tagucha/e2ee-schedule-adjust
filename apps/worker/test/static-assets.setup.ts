import { readFile } from "node:fs/promises"
import type { TestProject } from "vitest/node"

export default async function setup(project: TestProject) {
  project.provide("staticHeaders", await readFile(new URL("../../web/dist/_headers", import.meta.url), "utf8"))
}
