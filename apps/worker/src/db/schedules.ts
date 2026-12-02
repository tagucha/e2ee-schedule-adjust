import { and, asc, eq, exists, notExists } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import type { FormEnvelope, ScheduleRecord } from "@sa/shared"
import { responses, schedules } from "./schema"
import { toResponseRecord } from "./responses"
import { classifyUpdateForm } from "./conflicts"
import { writeResult } from "./result"

function toScheduleRecord(row: typeof schedules.$inferSelect): ScheduleRecord {
  const { id, joinVerifier, xWing, mlDsa65, ed25519, formVersion, iv, ciphertext, signature } = row
  return { scheduleId: id, joinVerifier, organizerPublicKey: { xWing, mlDsa65, ed25519 }, form: { formVersion, iv, ciphertext, signature } }
}

export function scheduleRepository(db: DrizzleD1Database) {
  const byId = (id: string) => db.select().from(schedules).where(eq(schedules.id, id))
  return {
    readOrganizerKey(id: string) {
      const { xWing, mlDsa65, ed25519 } = schedules
      return db.select({ xWing, mlDsa65, ed25519 }).from(schedules).where(eq(schedules.id, id)).get()
    },
    async readJoinVerifier(id: string) {
      const row = await db.select({ joinVerifier: schedules.joinVerifier }).from(schedules).where(eq(schedules.id, id)).get()
      return row?.joinVerifier
    },
    async read(id: string) {
      const row = await byId(id).get()
      return row && toScheduleRecord(row)
    },
    async manage(id: string) {
      const [rows, answerRows] = await db.batch([
        byId(id),
        db.select().from(responses).where(eq(responses.scheduleId, id)).orderBy(asc(responses.createdAt), asc(responses.id)),
      ])
      const row = rows[0]
      return row && { schedule: toScheduleRecord(row), responses: answerRows.map(toResponseRecord) }
    },
    async create({ scheduleId, organizerPublicKey, joinVerifier, form }: ScheduleRecord, now: string) {
      const result = await db.insert(schedules).values({
        id: scheduleId, ...organizerPublicKey, joinVerifier, ...form, createdAt: now,
      }).onConflictDoNothing({ target: schedules.id }).run()
      return writeResult(result.meta.changes === 1 ? null : "already_exists")
    },
    async update(id: string, form: FormEnvelope) {
      const matchingResponses = db.select({ id: responses.id }).from(responses).where(eq(responses.scheduleId, id))
      const update = db.update(schedules).set(form).where(and(
        eq(schedules.id, id), eq(schedules.formVersion, form.formVersion - 1), notExists(matchingResponses),
      ))
      const snapshot = db.select({
        formVersion: schedules.formVersion, iv: schedules.iv, ciphertext: schedules.ciphertext, signature: schedules.signature,
        hasResponses: exists(matchingResponses),
      }).from(schedules).where(eq(schedules.id, id))
      const [result, [saved]] = await db.batch([update, snapshot])
      if (result.meta.changes === 1) return writeResult()
      return writeResult(classifyUpdateForm(saved, Boolean(saved?.hasResponses), form))
    },
    async remove(id: string) {
      const rows = await db.delete(schedules).where(eq(schedules.id, id)).returning({ id: schedules.id })
      return writeResult(rows.length === 1 ? null : "not_found")
    },
  }
}
