import type { ResponseRecord, ScheduleRecord, SharedResponseRecord, SharedScheduleRecord } from "./api"

export type CreatedSchedule =
  | { kind: "organizer"; scheduleId: string; masterSeed: string; formKey: string }
  | { kind: "shared"; scheduleId: string; adminSeed: string; shareKey: string }

export type PendingSchedule = (
  | Extract<CreatedSchedule, { kind: "organizer" }> & { requestBody: { schedule: ScheduleRecord } }
  | Extract<CreatedSchedule, { kind: "shared" }> & { requestBody: { schedule: SharedScheduleRecord } }
) & { outcomeUnknown: boolean }

export type PendingAnswer = (
  | { kind: "organizer"; responseSeed: string; sourceSchedule: ScheduleRecord; requestBody: { response: ResponseRecord } }
  | {
    kind: "shared"
    editSeed: string
    sourceSchedule: SharedScheduleRecord
    requestBody: { response: SharedResponseRecord; editVerifier: string }
  }
) & { responseId: string; outcomeUnknown: boolean }
