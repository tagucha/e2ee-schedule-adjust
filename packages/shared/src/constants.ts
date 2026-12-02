export const MAX_DATES = 31
export const MAX_TIMES = 96
export const MAX_CELLS = MAX_DATES * MAX_TIMES
export const FORM_PADDING_BUCKETS = [1024, 2048, 4096, 8192, 16384, 32768] as const
export const RESPONSE_PADDED_BYTES = 4096
export const MAX_BODY_BYTES = 96 * 1024
export const MAX_RESPONSES = 200
export const MAX_TURNSTILE_TOKEN_LENGTH = 2048
export const MAX_FORM_VERSION = 0xffffffff
export const MAX_AUTH_SKEW_SECONDS = 300

export const TURNSTILE_ACTIONS = {
  W1: "create",
  W2: "answer",
  W3: "answer-update",
  W4: "schedule-edit",
  W5: "schedule-delete",
} as const
