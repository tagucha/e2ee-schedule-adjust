import { and, count, eq, lt, notExists, sql } from "drizzle-orm"
import type { DrizzleD1Database } from "drizzle-orm/d1"
import { MAX_RESPONSES } from "@sa/shared"
import type { ResponseRecord } from "@sa/shared"
import { responses, schedules } from "./schema"
import { classifyCreateResponse, classifyUpdateResponse } from "./conflicts"
import { writeResult } from "./result"

export function toResponseRecord(row: typeof responses.$inferSelect): ResponseRecord {
  const { id, mlDsa65, ed25519, formVersion, keyCommitment, iv, ciphertext, kemCiphertext, wrapIv, wrappedKey, signature } = row
  return { responseId: id, respondentPublicKey: { mlDsa65, ed25519 }, formVersion, keyCommitment, iv, ciphertext, kemCiphertext, wrapIv, wrappedKey, signature }
}

export function responseRepository(db: DrizzleD1Database) {
  const matches = (scheduleId: string, responseId: string) =>
    and(eq(responses.scheduleId, scheduleId), eq(responses.id, responseId))
  return {
    readRespondentKey(scheduleId: string, responseId: string) {
      const { mlDsa65, ed25519 } = responses
      return db.select({ mlDsa65, ed25519 }).from(responses).where(matches(scheduleId, responseId)).get()
    },
    async read(scheduleId: string, responseId: string) {
      const row = await db.select().from(responses).where(matches(scheduleId, responseId)).get()
      return row && toResponseRecord(row)
    },
    async create(scheduleId: string, record: ResponseRecord, now: string) {
      const { responseId, formVersion, respondentPublicKey, keyCommitment, iv, ciphertext, kemCiphertext, wrapIv, wrappedKey, signature } = record
      const existing = db.select({ id: responses.scheduleId }).from(responses).where(eq(responses.id, responseId))
      const version = db.select({ version: schedules.formVersion }).from(schedules).where(eq(schedules.id, scheduleId))
      const total = db.select({ count: count() }).from(responses).where(eq(responses.scheduleId, scheduleId))
      const insert = db.insert(responses).select(
        db.select({
          id: sql<string>`${responseId}`.as("id"), scheduleId: schedules.id, formVersion: schedules.formVersion,
          mlDsa65: sql<string>`${respondentPublicKey.mlDsa65}`.as("mlDsa65"), ed25519: sql<string>`${respondentPublicKey.ed25519}`.as("ed25519"),
          keyCommitment: sql<string>`${keyCommitment}`.as("keyCommitment"),
          iv: sql<string>`${iv}`.as("iv"), ciphertext: sql<string>`${ciphertext}`.as("ciphertext"), kemCiphertext: sql<string>`${kemCiphertext}`.as("kemCiphertext"),
          wrapIv: sql<string>`${wrapIv}`.as("wrapIv"), wrappedKey: sql<string>`${wrappedKey}`.as("wrappedKey"), signature: sql<string>`${signature}`.as("signature"),
          createdAt: sql<string>`${now}`.as("createdAt"),
        }).from(schedules).where(and(
          eq(schedules.id, scheduleId), eq(schedules.formVersion, formVersion),
          notExists(existing), lt(sql<number>`(${total})`, MAX_RESPONSES),
        )),
      )
      const snapshot = db.select({
        existingScheduleId: sql<string | null>`(${existing})`,
        currentVersion: sql<number | null>`(${version})`,
        responseCount: sql<number>`(${total})`,
      }).from(sql`(select 1)`)
      const [result, [saved]] = await db.batch([insert, snapshot])
      if (result.meta.changes === 1) return writeResult()
      return writeResult(classifyCreateResponse(saved, formVersion))
    },
    async update(scheduleId: string, record: ResponseRecord) {
      const { responseId, formVersion, keyCommitment, iv, ciphertext, kemCiphertext, wrapIv, wrappedKey, signature } = record
      const where = matches(scheduleId, responseId)
      const update = db.update(responses).set({ keyCommitment, iv, ciphertext, kemCiphertext, wrapIv, wrappedKey, signature })
        .where(and(where, eq(responses.formVersion, formVersion)))
      const snapshot = db.select({ formVersion: responses.formVersion }).from(responses).where(where)
      const [result, [saved]] = await db.batch([update, snapshot])
      if (result.meta.changes === 1) return writeResult()
      return writeResult(classifyUpdateResponse(saved?.formVersion, formVersion))
    },
  }
}
