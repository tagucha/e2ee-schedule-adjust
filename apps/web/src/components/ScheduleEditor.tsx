import { useId, useLayoutEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { formDefinitionSchema, MAX_DATES, MAX_TIMES, normalizeText } from "@sa/shared"
import type { FormDefinition } from "@sa/shared"
import { answersCopy, calendar, copy, fullWeekdays, lockedModeLabel, selectedDates } from "../copy"
import { candidateLabel, candidates, initialCalendarMonth, nextDate, slots, timeText, timeValue } from "../schedule/grid"
import { CalendarMonth } from "./Calendar"

export const initialForm: FormDefinition = {
  title: "", mode: "date", dates: [], weekdays: [], times: [{ startMinutes: 540, endMinutes: 600 }],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
export const isReady = (form: FormDefinition) => formDefinitionSchema.safeParse({ ...form, title: normalizeText(form.title) }).success
const modes = ["date", "weekday", "allday"] as const
const validMonth = (value: string) => /^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])$/.test(value)

export function ModeSelector({ mode, onChange }: { mode: FormDefinition["mode"]; onChange?: (mode: FormDefinition["mode"]) => void }) {
  const name = useId()
  if (!onChange) return <p className="lbl">{lockedModeLabel(copy[mode])}</p>
  return <fieldset className="mode-options"><legend className="lbl">{copy.mode}</legend><div className="seg">{modes.map(value => <label className={mode === value ? "on" : undefined} key={value}>
    <input className="vh" type="radio" name={name} value={value} checked={mode === value} onChange={() => onChange(value)} />
    {copy[value]}
  </label>)}</div></fieldset>
}

export function CalendarPicker({ dates, onChange }: { dates: string[]; onChange: (dates: string[]) => void }) {
  const [months, setMonths] = useState(() => dates.length ? [...new Set(dates.map(date => date.slice(0, 7)))] : [initialCalendarMonth(undefined, new Date()).toISOString().slice(0, 7)])
  const [month, setMonth] = useState("")
  const error = !month ? "" : !validMonth(month) ? calendar.invalidMonth : months.includes(month) ? calendar.duplicateMonth : ""
  const errorId = useId()
  const monthInput = useRef<HTMLInputElement>(null)
  return <>
    <div className="actions month-add">
      <label>{calendar.month}<input ref={monthInput} type="month" name="month" value={month} onChange={event => setMonth(event.target.value)}
        aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined} /></label>
      <button type="button" disabled={!month || Boolean(error)} onClick={() => { setMonths([...months, month].sort()); setMonth("") }}>{calendar.addMonth}</button>
    </div>
    <p id={errorId} aria-live="polite">{error}</p>
    <p role="status">{selectedDates(dates.length, MAX_DATES)}</p>
    {months.length === 0 ? <p className="lbl">{calendar.noMonths}</p> : <div className="calendar-list picker-months">
      {months.map(value => <CalendarMonth key={value} month={value} onRemove={() => {
        setMonths(months.filter(item => item !== value))
        if (dates.some(date => date.startsWith(value + "-"))) {
          onChange(dates.filter(date => !date.startsWith(value + "-")))
        }
        monthInput.current?.focus()
      }} render={date => {
        const selected = dates.includes(date)
        return <button type="button" aria-label={candidateLabel(date)} aria-pressed={selected} disabled={!selected && dates.length >= MAX_DATES}
          onClick={() => onChange(selected ? dates.filter(value => value !== date) : [...dates, date].sort())}>
          {Number(date.slice(-2))}
        </button>
      }} />)}
    </div>}
  </>
}

type Slot = ReturnType<typeof slots>[number]
export function CalendarSlots({ form, render, wide }: {
  form: FormDefinition; render: (slot: Slot) => ReactNode; wide?: boolean
}) {
  const cells = slots(form)
  const choices = new Map(form.dates.map((date, index) => [date, cells[index]]))
  const months = [...new Set(form.dates.map(date => date.slice(0, 7)))]
  return <div className="calendar-list">
    {months.map(month => <CalendarMonth key={month} month={month} wide={wide} render={date => {
      const cell = choices.get(date)
      return cell ? render(cell) : <span>{Number(date.slice(-2))}</span>
    }} />)}
  </div>
}

export function ScheduleGrid({ form, render, flipped = form.axesSwapped, renderBulk }: {
  form: FormDefinition; render: (slot: Slot) => ReactNode; flipped?: boolean
  renderBulk?: (candidate: string | number, cells: Slot[]) => ReactNode
}) {
  const header = useRef<HTMLTableSectionElement>(null)
  useLayoutEffect(() => {
    const element = header.current
    const scroller = element?.closest<HTMLElement>(".table-scroll")
    if (!element || !scroller) return
    const update = () => scroller.style.setProperty("--header-height", `${element.getBoundingClientRect().height}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(element)
    return () => observer.disconnect()
  }, [form.mode, form.dates.length, form.weekdays.length, form.times.length])
  const options = candidates(form)
  const cells = slots(form)
  if (!cells.length) return null
  if (form.mode === "allday") return <CalendarSlots form={form} render={render} />
  const timeLabels = cells.slice(0, form.times.length).map(cell => cell.time)
  const labels = options.map(candidateLabel)
  const columnLabels = flipped ? labels : timeLabels
  const rowLabels = flipped ? timeLabels : labels
  const optionAxis = form.mode === "weekday" ? copy.weekdayAxis : copy.dateAxis
  const bulkCell = (index: number) => renderBulk?.(options[index], cells.slice(index * form.times.length, (index + 1) * form.times.length))
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={copy.slots}
    onFocus={event => {
      if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
    }}>
    <table className="g"><thead ref={header}><tr><th className="axes-corner" scope="col">{flipped ? copy.timesAxis : optionAxis}<br />{flipped ? optionAxis : copy.timesAxis}</th>
      {columnLabels.map(label => <th key={label} scope="col">{label}</th>)}
      {renderBulk && !flipped && <th scope="col">{copy.bulk}</th>}</tr></thead>
      <tbody>{rowLabels.map((label, row) => <tr key={label}>
        <th scope="row">{label}</th>
        {columnLabels.map((_, column) => {
          const cell = cells[(flipped ? column : row) * form.times.length + (flipped ? row : column)]
          return <td key={cell.index}>{render(cell)}</td>
        })}
        {renderBulk && !flipped && <td>{bulkCell(row)}</td>}
      </tr>)}
      {renderBulk && flipped && <tr className="bulkrow"><th scope="row">{copy.bulk}</th>{labels.map((label, index) => <td key={label}>{bulkCell(index)}</td>)}</tr>}</tbody>
    </table>
  </div>
}

function DateEditor({ dates, change }: { dates: string[]; change: (dates: string[]) => void }) {
  const [date, setDate] = useState("")
  const id = useId()
  const parsed = new Date(date)
  const valid = validMonth(date.slice(0, 7)) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
  const error = !date ? "" : !valid ? calendar.invalidDate : dates.includes(date) ? calendar.duplicateDate : ""
  return <>
    <div className="paired-input">
      <label><span className="vh">{copy.dateAxis}</span><input type="date" name="date" value={date} onChange={event => setDate(event.target.value)}
        aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined} /></label>
      <button type="button" disabled={!valid || Boolean(error) || dates.length >= MAX_DATES} onClick={() => {
        change([...dates, date].sort())
        setDate(date === "9999-12-31" ? "" : nextDate(date))
      }}>{calendar.addDate}</button>
    </div>
    <p id={id} aria-live="polite">{error}</p>
    <ul className="actions chips">{dates.map(value => <li key={value}>
      <button type="button" aria-label={`${candidateLabel(value)} ${copy.delete}`} onClick={() => change(dates.filter(date => date !== value))}>{candidateLabel(value)} ×</button>
    </li>)}</ul>
    <p role="status">{selectedDates(dates.length, MAX_DATES)}</p>
  </>
}

function TimeEditor({ times, change, axis }: { times: FormDefinition["times"]; change: (times: FormDefinition["times"]) => void; axis: string }) {
  const [start, setStart] = useState(() => timeText(times.at(-1)?.endMinutes === 1440 ? 0 : times.at(-1)?.endMinutes ?? 540))
  const [step, setStep] = useState("60")
  const [manual, setManual] = useState("60")
  const id = useId()
  const minutes = Number(step === "custom" ? manual : step)
  const validStep = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440
  const startMinutes = timeValue(start)
  const endMinutes = startMinutes + minutes
  const duplicate = times.some(time => time.startMinutes === startMinutes && time.endMinutes === endMinutes)
  const error = !validStep ? calendar.invalidStep : start && endMinutes > 1440 ? calendar.invalidTime : duplicate ? calendar.duplicateTime : ""
  return <div className="grp" role="group" aria-label={axis}><span className="lbl">{axis}</span><div>
    <div className="tadd">
      <label>{copy.start}<input type="time" name="start" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>{copy.end}<input className="ro" name="end" readOnly value={validStep && start && endMinutes <= 1440 ? timeText(endMinutes) : ""} /></label>
      <div className="ivl"><label>{calendar.step}<select name="step" value={step} onChange={event => setStep(event.target.value)}>
        <option value="15">{calendar.step15}</option><option value="30">{calendar.step30}</option>
        <option value="60">{calendar.step60}</option><option value="custom">{calendar.customStep}</option>
      </select></label>
      {step === "custom" && <label>{calendar.minutes}<input type="number" name="minutes" inputMode="numeric" min={1} max={1440} step={1}
        value={manual} onChange={event => setManual(event.target.value)} aria-invalid={!validStep} aria-describedby={!validStep ? id : undefined} /></label>}
      </div>
      <button type="button" disabled={!start || Boolean(error) || times.length >= MAX_TIMES} onClick={() => {
        change([...times, { startMinutes, endMinutes }].sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes))
        setStart(endMinutes === 1440 ? "" : timeText(endMinutes))
      }}>{calendar.addTime}</button>
    </div>
    <p id={id} aria-live="polite">{error}</p>
    <ul className="actions chips">{times.map((time, index) => {
      const label = `${timeText(time.startMinutes)}–${timeText(time.endMinutes)}`
      return <li key={label}><button type="button" aria-label={`${label} ${copy.delete}`}
        onClick={() => change(times.filter((_, position) => position !== index))}>{label} ×</button></li>
    })}</ul>
  </div></div>
}

export function ScheduleEditor({ form, change, lockedMode = false }: {
  form: FormDefinition; change: (form: FormDefinition) => void; lockedMode?: boolean
}) {
  const rowAxis = form.axesSwapped ? copy.horizontal : copy.vertical
  const columnAxis = form.axesSwapped ? copy.vertical : copy.horizontal
  const [lastTimes, setLastTimes] = useState(form.mode === "allday" ? initialForm.times : form.times)
  function updateGrid(patch: Partial<FormDefinition>) {
    const next = { ...form, ...patch }
    const disabled = new Set(slots(form).filter(slot => slot.disabled).map(slot => slot.key))
    change({ ...next, disabledIndexes: slots(next).filter(slot => disabled.has(slot.key)).map(slot => slot.index) })
  }
  return <>
    <label>{copy.title}<input name="title" autoFocus required maxLength={100} value={form.title} onChange={event => change({ ...form, title: event.target.value })} /></label>
    <ModeSelector mode={form.mode} onChange={lockedMode ? undefined : mode => {
      if (form.mode !== "allday") setLastTimes(form.times)
      updateGrid({
        mode, dates: mode === "weekday" ? [] : form.dates, weekdays: [],
        times: mode === "allday" ? [] : form.mode === "allday" ? lastTimes : form.times,
        axesSwapped: mode === "allday" ? false : form.axesSwapped,
      })
    }} />
    {form.mode !== "allday" && <label>
      <input type="checkbox" checked={form.axesSwapped} onChange={event => change({ ...form, axesSwapped: event.target.checked })} />{copy.axes}
    </label>}
    {form.mode === "weekday" ? <div className="grp" role="group" aria-label={copy.weekdayAxis + rowAxis}><span className="lbl">{copy.weekdayAxis}{rowAxis}</span><div className="weekdays">
      {fullWeekdays.map((label, value) => <label key={label} className="wk">
        <input type="checkbox" checked={form.weekdays.includes(value)} onChange={() => updateGrid({
          weekdays: form.weekdays.includes(value) ? form.weekdays.filter(day => day !== value) : [...form.weekdays, value].sort(),
        })} />{label}
      </label>)}
    </div></div> : <div className="grp" role="group" aria-label={form.mode === "date" ? copy.dateAxis + rowAxis : copy.dates}><span className="lbl">{form.mode === "date" ? copy.dateAxis + rowAxis : copy.dates}</span><div>
      {form.mode === "allday" ? <CalendarPicker dates={form.dates} onChange={dates => updateGrid({ dates })} />
        : <DateEditor dates={form.dates} change={dates => updateGrid({ dates })} />}
    </div></div>}
    {form.mode !== "allday" && <>
      <TimeEditor axis={copy.timesAxis + columnAxis} times={form.times} change={times => updateGrid({ times })} />
      <ScheduleGrid form={form} render={slot => <button type="button" className="create-cell" aria-pressed={!slot.disabled}
        aria-label={slot.label}
        onClick={() => change({ ...form, disabledIndexes: slot.disabled ? form.disabledIndexes.filter(index => index !== slot.index) : [...form.disabledIndexes, slot.index].sort((a, b) => a - b) })}>
        {slot.disabled ? answersCopy.no.mark : answersCopy.yes.mark}
      </button>} />
    </>}
  </>
}

export function AxisControl({ form, flipped, onChange }: {
  form: FormDefinition; flipped: boolean; onChange: (flipped: boolean) => void
}) {
  const axis = form.mode === "weekday" ? copy.weekdayAxis : copy.dateAxis
  return <div className="actions"><label><input type="checkbox" checked={flipped} onChange={event => onChange(event.target.checked)} />{copy.axes}</label>
    <span>{axis}{flipped ? copy.horizontal : copy.vertical} · {copy.timesAxis}{flipped ? copy.vertical : copy.horizontal}</span>
  </div>
}
