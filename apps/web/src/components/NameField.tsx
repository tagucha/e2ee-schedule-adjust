import { inputStyle } from "./controlStyles"
import { Icon } from "./common"
import { useId } from "react"
import { countCodePoints, normalizeText } from "@sa/shared"
import { copy, nameLimit } from "../copy"

export function NameField({ value, onChange }: { value: string; onChange?: (value: string) => void }) {
  const id = useId()
  const length = countCodePoints(normalizeText(value))
  return <div className="grid gap-[.35rem]">
    <div className="flex max-w-96 justify-between gap-2 text-label leading-[1.4] text-muted"><label htmlFor={id + "-name"}>{copy.name}</label><span id={id}>{length}/10</span></div>
    <input className={inputStyle + " max-w-96"} id={id + "-name"} name="name" autoFocus required autoComplete="name" value={value} aria-invalid={length > 10}
      aria-describedby={length > 10 ? id + " " + id + "-error" : id} readOnly={!onChange} onChange={event => onChange?.(event.target.value)} />
    {length > 10 && <p id={id + "-error"} className="text-sm text-error-fg">{nameLimit(length)}</p>}
    <p className="flex max-w-[40rem] items-start gap-2 text-sm text-muted"><Icon className="mt-[.2rem]" name="Lock" />{copy.answerNote}</p>
  </div>
}
