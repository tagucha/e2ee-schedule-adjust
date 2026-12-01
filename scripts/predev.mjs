import { copyFile } from "node:fs/promises"
import { constants } from "node:fs"

try {
  await copyFile("apps/worker/.dev.vars.example", "apps/worker/.dev.vars", constants.COPYFILE_EXCL)
} catch (error) {
  if (error.code !== "EEXIST") throw error
}
