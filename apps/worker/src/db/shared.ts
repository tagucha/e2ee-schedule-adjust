import { and, count, eq, lt, notExists, sql } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import { MAX_RESPONSES } from "@sa/shared"
import type { SharedBoardResponse, SharedResponseRecord, SharedScheduleRecord } from "@sa/shared"
import { sharedDeletedSchedules, sharedResponses, sharedSchedules } from "./schema"
import { writeResult } from "./result"

export function sharedRepository(db: DrizzleD1Database) {
  const scheduleMatch = (scheduleId: string) => eq(sharedSchedules.id, scheduleId)
  const responseMatch = (scheduleId: string, responseId: string) =>
    and(eq(sharedResponses.scheduleId, scheduleId), eq(sharedResponses.id, responseId))

  return {
    async readJoinVerifier(scheduleId: string) {
      const { joinVerifier } = sharedSchedules
      const row = await db.select({ joinVerifier }).from(sharedSchedules).where(scheduleMatch(scheduleId)).get()
      return row?.joinVerifier
    },
    async readDeleteVerifier(scheduleId: string) {
      const { deleteVerifier } = sharedSchedules
      const row = await db.select({ deleteVerifier }).from(sharedSchedules).where(scheduleMatch(scheduleId)).get()
      return row?.deleteVerifier
    },
    async readEditVerifier(scheduleId: string, responseId: string) {
      const { editVerifier } = sharedResponses
      const row = await db.select({ editVerifier }).from(sharedResponses).where(responseMatch(scheduleId, responseId)).get()
      return row?.editVerifier
    },
    async readBoard(scheduleId: string): Promise<SharedBoardResponse | undefined> {
      const { joinVerifier, deleteVerifier, iv, ciphertext } = sharedSchedules
      const scheduleQuery = db.select({ joinVerifier, deleteVerifier, iv, ciphertext })
        .from(sharedSchedules).where(scheduleMatch(scheduleId))
      const responseQuery = db.select({ responseId: sharedResponses.id, iv: sharedResponses.iv, ciphertext: sharedResponses.ciphertext })
        .from(sharedResponses).where(eq(sharedResponses.scheduleId, scheduleId))
        .orderBy(sharedResponses.createdAt, sharedResponses.id).limit(MAX_RESPONSES)
      const [[row], responses] = await db.batch([scheduleQuery, responseQuery])
      if (!row) return
      return { schedule: { scheduleId, joinVerifier: row.joinVerifier, deleteVerifier: row.deleteVerifier, form: { iv: row.iv, ciphertext: row.ciphertext } }, responses }
    },
    async createSchedule(record: SharedScheduleRecord, now: string) {
      const { scheduleId, joinVerifier, deleteVerifier, form } = record
      const deleted = db.select({ id: sharedDeletedSchedules.id }).from(sharedDeletedSchedules)
        .where(eq(sharedDeletedSchedules.id, scheduleId))
      const result = await db.insert(sharedSchedules).select(
        db.select({
          id: sql<string>`${scheduleId}`.as("id"),
          joinVerifier: sql<string>`${joinVerifier}`.as("joinVerifier"),
          deleteVerifier: sql<string>`${deleteVerifier}`.as("deleteVerifier"),
          iv: sql<string>`${form.iv}`.as("iv"),
          ciphertext: sql<string>`${form.ciphertext}`.as("ciphertext"),
          createdAt: sql<string>`${now}`.as("createdAt"),
        }).from(sql`(select 1)`).where(notExists(deleted)),
      ).onConflictDoNothing()
      return writeResult(result.meta.changes === 1 ? null : "already_exists")
    },
    async createResponse(scheduleId: string, record: SharedResponseRecord, editVerifier: string, now: string) {
      const { responseId, iv, ciphertext } = record
      const existing = db.select({ id: sharedResponses.id }).from(sharedResponses).where(eq(sharedResponses.id, responseId))
      const schedule = db.select({ id: sharedSchedules.id }).from(sharedSchedules).where(scheduleMatch(scheduleId))
      const total = db.select({ count: count() }).from(sharedResponses).where(eq(sharedResponses.scheduleId, scheduleId))
      const insert = db.insert(sharedResponses).select(
        db.select({
          id: sql<string>`${responseId}`.as("id"),
          scheduleId: sharedSchedules.id,
          editVerifier: sql<string>`${editVerifier}`.as("editVerifier"),
          iv: sql<string>`${iv}`.as("iv"),
          ciphertext: sql<string>`${ciphertext}`.as("ciphertext"),
          createdAt: sql<string>`${now}`.as("createdAt"),
        }).from(sharedSchedules).where(and(
          scheduleMatch(scheduleId), notExists(existing), lt(sql<number>`(${total})`, MAX_RESPONSES),
        )),
      )
      const snapshot = db.select({
        existing: sql<string | null>`(${existing})`,
        schedule: sql<string | null>`(${schedule})`,
        total: sql<number>`(${total})`,
      }).from(sql`(select 1)`)
      const [result, [saved]] = await db.batch([insert, snapshot])
      if (result.meta.changes === 1) return writeResult()
      if (saved.existing) return writeResult("already_exists")
      if (!saved.schedule) return writeResult("not_found")
      if (saved.total >= MAX_RESPONSES) return writeResult("response_limit_reached")
      return writeResult("internal_error")
    },
    async updateResponse(scheduleId: string, { responseId, iv, ciphertext }: SharedResponseRecord) {
      const result = await db.update(sharedResponses).set({ iv, ciphertext }).where(responseMatch(scheduleId, responseId))
      return writeResult(result.meta.changes === 1 ? null : "not_found")
    },
    async deleteSchedule(scheduleId: string, now: string) {
      const where = scheduleMatch(scheduleId)
      const markDeleted = db.insert(sharedDeletedSchedules).select(
        db.select({ id: sharedSchedules.id, deletedAt: sql<string>`${now}`.as("deletedAt") })
          .from(sharedSchedules).where(where),
      )
      const remove = db.delete(sharedSchedules).where(where).returning({ id: sharedSchedules.id })
      const [, deleted] = await db.batch([markDeleted, remove])
      return writeResult(deleted.length === 1 ? null : "not_found")
    },
  }
}
