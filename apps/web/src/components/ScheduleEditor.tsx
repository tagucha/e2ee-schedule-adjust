import { useState } from "react"
import type { ReactNode } from "react"
import { MAX_DATES, MAX_TIMES } from "@sa/shared"
import type { FormDefinition } from "@sa/shared"
import { calendar, copy, fullWeekdays, monthLabel, weekdays } from "../copy"
import { calendarDays, candidateLabel, candidates, initialCalendarMonth, slots, timeText, timeValue } from "../schedule/grid"

export const initialForm: FormDefinition = {
  title: "", mode: "date", dates: [], weekdays: [], times: [{ startMinutes: 540, endMinutes: 600 }],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
const modes = ["date", "weekday", "allday"] as const

export function ModeSelector({ mode, onChange }: { mode: FormDefinition["mode"]; onChange?: (mode: FormDefinition["mode"]) => void }) {
  return <fieldset className="mode-options"><legend>{copy.mode}</legend>{modes.map(value => <label key={value}>
    <input type="radio" name="mode" value={value} checked={mode === value} disabled={!onChange} onChange={() => onChange?.(value)} />
    {copy[value]}
  </label>)}</fieldset>
}

export function CalendarPicker({ dates, onChange }: { dates: string[]; onChange: (dates: string[]) => void }) {
  const [month, setMonth] = useState(() => initialCalendarMonth(dates[0], new Date()))
  const year = month.getUTCFullYear()
  const index = month.getUTCMonth()
  const move = (offset: number) => setMonth(new Date(Date.UTC(year, index + offset, 1)))
  const label = monthLabel(year, index + 1)
  return <div>
    <div className="actions"><button type="button" onClick={() => move(-1)}>{calendar.previous}</button>
      <strong aria-live="polite">{label}</strong><button type="button" onClick={() => move(1)}>{calendar.next}</button></div>
    <div className="calendar" role="group" aria-label={label}>
      {weekdays.map(value => <span key={value}>{value}</span>)}
      {calendarDays(year, index).map((date, offset) => date
        ? <button type="button" key={date} aria-label={candidateLabel(date)} aria-pressed={dates.includes(date)}
          disabled={!dates.includes(date) && dates.length >= MAX_DATES}
          onClick={() => onChange(dates.includes(date) ? dates.filter(value => value !== date) : [...dates, date].sort())}>
          {Number(date.slice(-2))}
        </button> : <span key={offset} />)}
    </div>
  </div>
}

type Slot = ReturnType<typeof slots>[number]
export function ScheduleGrid({ form, render, flipped = form.axesSwapped }: {
  form: FormDefinition; render: (slot: Slot) => ReactNode; flipped?: boolean
}) {
  const options = candidates(form)
  const cells = slots(form)
  if (!cells.length) return null
  if (form.mode === "allday") {
    const choices = new Map(form.dates.map((date, index) => [date, cells[index]]))
    const months = [...new Set(form.dates.map(date => date.slice(0, 7)))]
    return <div className="calendar-list" role="group" aria-label={copy.slots}>
      {months.map(month => {
        const [year, index] = month.split("-").map(Number)
        return <section key={month} aria-label={monthLabel(year, index)}>
          <h3>{monthLabel(year, index)}</h3>
          <div className="calendar">
            {weekdays.map(value => <span key={value}>{value}</span>)}
            {calendarDays(year, index - 1).map((date, position) => {
              const cell = date ? choices.get(date) : undefined
              return <div key={date ?? position}>{cell ? render(cell) : <span aria-hidden="true">{date && Number(date.slice(-2))}</span>}</div>
            })}
          </div>
        </section>
      })}
    </div>
  }
  const columns = flipped ? options.length : form.times.length
  const rows = flipped ? form.times.length : options.length
  const timeLabels = cells.slice(0, form.times.length).map(cell => cell.time)
  const labels = options.map(candidateLabel)
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={copy.slots}>
    <table><thead><tr><td />{(flipped ? labels : timeLabels).map((label, index) => <th key={index} scope="col">{label}</th>)}</tr></thead>
      <tbody>{Array.from({ length: rows }, (_, row) => <tr key={row}>
        <th scope="row">{(flipped ? timeLabels : labels)[row]}</th>
        {Array.from({ length: columns }, (_, column) => {
          const cell = cells[(flipped ? column : row) * form.times.length + (flipped ? row : column)]
          return <td key={cell.index}>{render(cell)}</td>
        })}
      </tr>)}</tbody>
    </table>
  </div>
}

export function ScheduleEditor({ form, change, lockedMode = false }: {
  form: FormDefinition; change: (form: FormDefinition) => void; lockedMode?: boolean
}) {
  function updateGrid(patch: Partial<FormDefinition>) {
    const next = { ...form, ...patch }
    const disabled = new Set(slots(form).filter(slot => slot.disabled).map(slot => slot.key))
    change({ ...next, disabledIndexes: slots(next).filter(slot => disabled.has(slot.key)).map(slot => slot.index) })
  }
  return <>
    <label>{copy.title}<input required maxLength={100} value={form.title} onChange={event => change({ ...form, title: event.target.value })} /></label>
    <ModeSelector mode={form.mode} onChange={lockedMode ? undefined : mode => change({
      ...initialForm, title: form.title, mode, dates: mode === "weekday" ? [] : form.dates,
      weekdays: mode === "weekday" ? form.weekdays : [], times: mode === "allday" ? [] : initialForm.times,
    })} />
    {form.mode === "weekday" ? <fieldset><legend>{copy.weekdays}</legend>
      {fullWeekdays.map((label, value) => <label key={label}>
        <input type="checkbox" checked={form.weekdays.includes(value)} onChange={() => updateGrid({
          weekdays: form.weekdays.includes(value) ? form.weekdays.filter(day => day !== value) : [...form.weekdays, value].sort(),
        })} />{label}
      </label>)}
    </fieldset> : <fieldset><legend>{copy.dates}</legend>
      <CalendarPicker dates={form.dates} onChange={dates => updateGrid({ dates })} />
      <ul className="actions">{form.dates.map(date => <li key={date}>{candidateLabel(date)}
        <button type="button" aria-label={`${candidateLabel(date)} ${copy.delete}`}
          onClick={() => updateGrid({ dates: form.dates.filter(value => value !== date) })}>{copy.delete}</button></li>)}</ul>
    </fieldset>}
    {form.mode !== "allday" && <>
      <fieldset><legend>{copy.times} · {copy.timezone}</legend>{form.times.map((time, index) => <div className="actions" key={index}>
        {(["startMinutes", "endMinutes"] as const).map(field => <label key={field}>{field === "startMinutes" ? copy.start : copy.end}
          <input type="text" inputMode="numeric" placeholder="09:00" aria-label={`${index + 1} ${field === "startMinutes" ? copy.start : copy.end}`}
            key={`${index}/${field}/${time[field]}`} defaultValue={timeText(time[field])}
            onBlur={event => {
              const text = event.target.value
              if (!/^\d{1,2}:[0-5]\d$/.test(text) || timeValue(text) > 1440) { event.target.value = timeText(time[field]); return }
              updateGrid({ times: form.times.map((value, position) => position === index ? { ...value, [field]: timeValue(text) } : value) })
            }} />
        </label>)}
        <button type="button" onClick={() => updateGrid({ times: form.times.filter((_, position) => index !== position) })}>{copy.delete}</button>
      </div>)}
      <button type="button" disabled={form.times.length >= MAX_TIMES} onClick={() => {
        const used = new Set(form.times.map(time => time.startMinutes))
        const startMinutes = Array.from({ length: 96 }, (_, index) => ((index + 36) % 96) * 15).find(start => !used.has(start))
        if (startMinutes !== undefined) updateGrid({ times: [...form.times, { startMinutes, endMinutes: Math.min(startMinutes + 60, 1440) }] })
      }}>{copy.add}</button></fieldset>
      <label><input type="checkbox" checked={form.axesSwapped} onChange={event => change({ ...form, axesSwapped: event.target.checked })} />{copy.axes}</label>
      <ScheduleGrid form={form} render={slot => <button type="button" aria-pressed={!slot.disabled}
        aria-label={`${slot.label} ${slot.disabled ? copy.disabled : copy.enabled}`}
        onClick={() => change({ ...form, disabledIndexes: slot.disabled ? form.disabledIndexes.filter(index => index !== slot.index) : [...form.disabledIndexes, slot.index].sort((a, b) => a - b) })}>
        {slot.disabled ? copy.disabled : copy.enabled}
      </button>} />
    </>}
  </>
}
