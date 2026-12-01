import { existsSync, readFileSync, readdirSync } from "node:fs"
import { matchesGlob } from "node:path"

const { rules, ignore } = JSON.parse(readFileSync(new URL("./forbidden-terms.json", import.meta.url), "utf8"))
const files = ["README.md", ...["docs", "apps/web/src/copy"].flatMap(dir =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => `${entry.parentPath}/${entry.name}`) : [])]

for (const file of files) {
  if (!existsSync(file) || ignore.some(pattern => matchesGlob(file, pattern))) continue
  for (const { paths, exceptPaths = [], terms, reason } of rules) {
    if (!paths.some(pattern => matchesGlob(file, pattern)) || exceptPaths.some(pattern => matchesGlob(file, pattern))) continue
    readFileSync(file, "utf8").split("\n").forEach((line, index) => {
      for (const term of terms) {
        if (!line.includes(term)) continue
        process.stderr.write(`${file}:${index + 1}: ${term} (${reason})\n`)
        process.exitCode = 1
      }
    })
  }
}
