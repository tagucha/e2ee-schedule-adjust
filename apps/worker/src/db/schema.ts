import { foreignKey, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core"

export const schedules = sqliteTable("schedules", {
  id: text().primaryKey().notNull(),
  joinVerifier: text("join_verifier").notNull(),
  xWing: text("organizer_xwing_pk").notNull(),
  mlDsa65: text("organizer_mldsa_pk").notNull(),
  ed25519: text("organizer_ed25519_pk").notNull(),
  formVersion: integer("form_version").notNull(),
  iv: text("form_iv").notNull(),
  ciphertext: text("form_ciphertext").notNull(),
  signature: text("form_signature").notNull(),
  createdAt: text("created_at").notNull(),
}, table => [uniqueIndex("schedules_id_version_uidx").on(table.id, table.formVersion)])

export const responses = sqliteTable("responses", {
  id: text().primaryKey().notNull(),
  scheduleId: text("schedule_id").notNull(),
  formVersion: integer("form_version").notNull(),
  mlDsa65: text("respondent_mldsa_pk").notNull(),
  ed25519: text("respondent_ed25519_pk").notNull(),
  keyCommitment: text("key_commitment").notNull(),
  iv: text().notNull(),
  ciphertext: text().notNull(),
  kemCiphertext: text("kem_ciphertext").notNull(),
  wrapIv: text("wrap_iv").notNull(),
  wrappedKey: text("wrapped_key").notNull(),
  signature: text().notNull(),
  createdAt: text("created_at").notNull(),
}, table => [
  foreignKey({ columns: [table.scheduleId, table.formVersion], foreignColumns: [schedules.id, schedules.formVersion] }).onDelete("cascade"),
  index("responses_schedule_idx").on(table.scheduleId, table.createdAt),
])

export const sharedSchedules = sqliteTable("shared_schedules", {
  id: text().primaryKey().notNull(),
  joinVerifier: text("join_verifier").notNull(),
  deleteVerifier: text("delete_verifier").notNull(),
  iv: text("form_iv").notNull(),
  ciphertext: text("form_ciphertext").notNull(),
  createdAt: text("created_at").notNull(),
})

export const sharedResponses = sqliteTable("shared_responses", {
  id: text().primaryKey().notNull(),
  scheduleId: text("schedule_id").notNull().references(() => sharedSchedules.id, { onDelete: "cascade" }),
  editVerifier: text("edit_verifier").notNull(),
  iv: text().notNull(),
  ciphertext: text().notNull(),
  createdAt: text("created_at").notNull(),
}, table => [index("shared_responses_schedule_idx").on(table.scheduleId, table.createdAt)])

export const sharedDeletedSchedules = sqliteTable("shared_deleted_schedules", {
  id: text().primaryKey().notNull(),
  deletedAt: text("deleted_at").notNull(),
})
