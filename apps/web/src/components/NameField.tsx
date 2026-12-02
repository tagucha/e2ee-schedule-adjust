import { useId } from "react"
import { countCodePoints, normalizeText } from "@sa/shared"
import { copy, nameLimit } from "../copy"

export function NameField({ value, onChange }: { value: string; onChange?: (value: string) => void }) {
  const id = useId()
  const length = countCodePoints(normalizeText(value))
  return <div className="name-field">
    <div className="name-header lbl"><label htmlFor={id + "-name"}>{copy.name}</label><span id={id}>{length}/10</span></div>
    <input id={id + "-name"} name="name" autoFocus required autoComplete="name" value={value} aria-invalid={length > 10}
      aria-describedby={length > 10 ? id + " " + id + "-error" : id} readOnly={!onChange} onChange={event => onChange?.(event.target.value)} />
    {length > 10 && <p id={id + "-error"} className="field-error">{nameLimit(length)}</p>}
    <p className="lbl">{copy.answerNote}</p>
  </div>
}
