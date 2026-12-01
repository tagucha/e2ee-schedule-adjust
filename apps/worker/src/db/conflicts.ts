import { MAX_RESPONSES } from "@sa/shared"
import type { FormEnvelope } from "@sa/shared"

export function classifyCreateResponse(snapshot: {
  existingScheduleId: string | null; currentVersion: number | null; responseCount: number;
}, version: number) {
  if (snapshot.existingScheduleId !== null) return "already_exists"
  if (snapshot.currentVersion === null) return "not_found"
  if (snapshot.currentVersion !== version) return "form_version_mismatch"
  if (snapshot.responseCount >= MAX_RESPONSES) return "response_limit_reached"
  return "internal_error"
}

export function classifyUpdateForm(saved: FormEnvelope | undefined, hasResponses: boolean, desired: FormEnvelope) {
  if (!saved) return "not_found"
  if (saved.formVersion === desired.formVersion && saved.iv === desired.iv
    && saved.ciphertext === desired.ciphertext && saved.signature === desired.signature) return null
  if (hasResponses) return "schedule_locked"
  return saved.formVersion !== desired.formVersion - 1 ? "form_version_mismatch" : "internal_error"
}

export function classifyUpdateResponse(currentVersion: number | undefined, version: number) {
  if (currentVersion === undefined) return "not_found"
  return currentVersion !== version ? "form_version_mismatch" : "internal_error"
}
