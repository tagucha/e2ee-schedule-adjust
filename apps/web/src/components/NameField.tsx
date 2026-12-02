import { inputStyle } from "./controlStyles"
import { Icon } from "./common"
import { useId } from "react"
import { countCodePoints, normalizeText } from "@sa/shared"
import { copy, nameLimit } from "../copy"
import { responseAccess, sharedAccess } from "../copy/securityDetail"

export function NameField({ value, onChange, shared = false }: { value: string; shared?: boolean; onChange?: (value: string) => void }) {
  const id = useId()
  const length = countCodePoints(normalizeText(value))
  return <div className="grid gap-[.35rem]">
    <div className="flex max-w-96 justify-between gap-2 text-label leading-[1.4] text-muted"><label htmlFor={id + "-name"}>{copy.name}</label><span id={id}>{length}/10</span></div>
    <input className={inputStyle + " max-w-96"} id={id + "-name"} name="name" required autoComplete="name" value={value} aria-invalid={length > 10}
      aria-describedby={`${id} ${id}-access${length > 10 ? ` ${id}-error` : ""}`} readOnly={!onChange} onChange={event => onChange?.(event.target.value)} />
    {length > 10 && <p id={id + "-error"} className="text-sm text-error-fg">{nameLimit(length)}</p>}
    <p id={id + "-access"} className="flex max-w-[40rem] items-start gap-2 text-sm text-muted"><Icon className="mt-[.2rem]" name={shared ? "Eye" : "Lock"} />{shared ? sharedAccess : responseAccess}</p>
  </div>
}
