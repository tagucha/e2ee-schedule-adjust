import { useId } from "react"
import { countCodePoints, normalizeText } from "@sa/shared"
import { copy, nameLimit } from "../copy"

export function NameField({ value, onChange }: { value: string; onChange?: (value: string) => void }) {
  const id = useId()
  const length = countCodePoints(normalizeText(value))
  return <>
    <label>{copy.name}<input name="name" autoFocus required autoComplete="name" value={value} aria-invalid={length > 10}
      aria-describedby={id} readOnly={!onChange} onChange={event => onChange?.(event.target.value)} /></label>
    <p id={id}>{length}/10{length > 10 && <> · {nameLimit(length)}</>}</p>
    <p>{copy.answerNote}</p>
  </>
}
