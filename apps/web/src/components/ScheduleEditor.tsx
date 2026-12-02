import { buttonStyle, inputStyle, selectStyle, checkboxLabelStyle } from "./controlStyles"
import { useId, useLayoutEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { formDefinitionSchema, MAX_TIMES, normalizeText } from "@sa/shared"
import type { FormDefinition } from "@sa/shared"
import { answersCopy, calendar, copy, fullWeekdays, yearLabel } from "../copy"
import { candidateLabel, candidates, initialCalendarMonth, slots, timeText, timeValue, yearStarts } from "../schedule/grid"
import { CalendarMonth, CalendarPicker } from "./Calendar"

export const initialForm: FormDefinition = {
  title: "", mode: "date", dates: [], weekdays: [], times: [],
  disabledIndexes: [], axesSwapped: false, timezone: "Asia/Tokyo",
}
export const isReady = (form: FormDefinition) => formDefinitionSchema.safeParse({ ...form, title: normalizeText(form.title) }).success
const modes = ["date", "weekday", "allday"] as const

function ModeSelector({ mode, onChange }: { mode: FormDefinition["mode"]; onChange: (mode: FormDefinition["mode"]) => void }) {
  const name = useId()
  return <fieldset className="border-0"><legend className="mb-[.35rem] text-label leading-[1.4] text-muted">{copy.mode}</legend><div className="grid max-w-[40rem] grid-cols-3 border border-line max-md:grid-cols-1">{modes.map(value => <label className="relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-[.4rem] p-[.55rem] not-first:border-s not-first:border-line has-checked:bg-ink has-checked:text-paper has-[:focus-visible]:focus-ring-inset max-md:not-first:border-s-0 max-md:not-first:border-t" key={value}>
    <input className="absolute inset-0 size-full cursor-[inherit] opacity-0 focus-visible:outline-none focus-visible:shadow-none" type="radio" name={name} value={value} checked={mode === value} onChange={() => onChange(value)} />
    {copy[value]}
  </label>)}</div></fieldset>
}

type Slot = ReturnType<typeof slots>[number]
export function CalendarSlots({ form, render, wide }: {
  form: FormDefinition; render: (slot: Slot) => ReactNode; wide?: boolean
}) {
  const cells = slots(form)
  const choices = new Map(form.dates.map((date, index) => [date, cells[index]]))
  const months = [...new Set(form.dates.map(date => date.slice(0, 7)))]
  return <div className={wide ? "grid grid-cols-1 gap-5" : "grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-6"}>
    {months.map(month => <CalendarMonth key={month} month={month} wide={wide} render={date => {
      const cell = choices.get(date)
      return cell ? render(cell) : <span className={wide ? "block px-[.3rem] py-[.2rem] text-start text-xs leading-none text-muted" : "grid min-h-11 place-content-center text-muted"}>{Number(date.slice(-2))}</span>
    }} />)}
  </div>
}

export function ScheduleGrid({ form, render, flipped = form.axesSwapped, renderBulk, wide = false, label = copy.slots }: {
  form: FormDefinition; render: (slot: Slot) => ReactNode; flipped?: boolean
  wide?: boolean; label?: string; renderBulk?: (candidate: string | number, cells: Slot[]) => ReactNode
}) {
  const scrollRegion = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLTableSectionElement>(null)
  useLayoutEffect(() => {
    const element = header.current
    const scroller = scrollRegion.current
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
  const years = form.mode === "date" ? yearStarts(form.dates) : new Set<number>()
  const dateHeading = (label: string, index: number) => years.has(index)
    ? <><span className="block text-xs text-muted">{yearLabel(form.dates[index].slice(0, 4))}</span>{label}</>
    : label
  const columnLabels = flipped ? labels : timeLabels
  const rowLabels = flipped ? timeLabels : labels
  const optionAxis = form.mode === "weekday" ? copy.weekdayAxis : copy.dateAxis
  const rowHeaderStyle = "sticky start-0 z-1 w-(--axis-width) min-w-(--axis-width) bg-paper px-2 text-start whitespace-nowrap"
  const columnHeaderStyle = "sticky top-0 z-2 bg-paper pt-[.3rem] pb-[.375rem] text-center align-bottom"
  const bulkCell = (index: number) => renderBulk?.(options[index], cells.slice(index * form.times.length, (index + 1) * form.times.length))
  return <div ref={scrollRegion} data-slot="table-scroll" className="max-h-[65dvh] overflow-auto border border-line bg-paper [--axis-width:7rem] scroll-pt-[var(--header-height,0px)] scroll-pl-(--axis-width) focus-visible:-outline-offset-2 focus-visible:shadow-[inset_0_0_0_4px_var(--focus-inner)] max-md:[--axis-width:6.3rem]" tabIndex={0} role="region" aria-label={label}
    onFocus={event => {
      if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
    }}>
    <table data-grid="" className={`w-max min-w-full table-fixed border-separate border-spacing-0
      [&_:is(th,td)]:border-r [&_:is(th,td)]:border-b [&_:is(th,td)]:border-line [&_tr>:last-child]:border-r-0 [&_tbody_tr:last-child>*]:border-b-0 [&_thead_th]:text-muted [&_:is(th,td)]:text-xs [&_th]:font-normal [&_td]:text-center
      [&_td]:min-w-(--cell-width) [&_thead_th:not(:first-child)]:min-w-(--cell-width)
      ${wide ? "[--cell-width:7.5rem]" : "[--cell-width:6.6rem] max-md:[--cell-width:6rem]"}`}>
      <thead ref={header}><tr><th data-slot="axes-corner" className="sticky top-0 start-0 z-3 w-(--axis-width) min-w-(--axis-width) bg-paper px-2 pt-[.3rem] pb-[.375rem] text-start align-bottom" scope="col">{flipped ? copy.timesAxis : optionAxis}<br />{flipped ? optionAxis : copy.timesAxis}</th>
      {columnLabels.map((label, column) => <th className={columnHeaderStyle} key={flipped ? options[column] : label} scope="col">{flipped ? dateHeading(label, column) : label}</th>)}
      {renderBulk && !flipped && <th className={columnHeaderStyle} scope="col">{copy.bulk}</th>}</tr></thead>
      <tbody className={renderBulk && flipped ? "[&>tr:nth-last-child(2)>*]:border-b-0" : undefined}>{rowLabels.map((label, row) => <tr key={flipped ? label : options[row]}>
        <th className={rowHeaderStyle} scope="row">{flipped ? label : dateHeading(label, row)}</th>
        {columnLabels.map((_, column) => {
          const cell = cells[(flipped ? column : row) * form.times.length + (flipped ? row : column)]
          return <td key={cell.index}>{render(cell)}</td>
        })}
        {renderBulk && !flipped && <td>{bulkCell(row)}</td>}
      </tr>)}
      {renderBulk && flipped && <tr className="[&>*]:border-t-3 [&>*]:border-double"><th className={rowHeaderStyle} scope="row">{copy.bulk}</th>{options.map((option, index) => <td key={option}>{bulkCell(index)}</td>)}</tr>}</tbody>
    </table>
  </div>
}

function CandidateSection({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return <section className="grid min-w-0 gap-[.4rem]" aria-labelledby={id}>
    <h2 className="text-[.95rem] tracking-[.06em]" id={id}>{title}</h2>
    <div className="grid min-w-0 gap-3 border border-line bg-soft p-[.85rem] max-xs:p-2">{children}</div>
  </section>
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
  return <CandidateSection title={axis}><div>
    <div className="grid max-w-[46rem] grid-cols-[repeat(3,minmax(0,1fr))_auto] items-end gap-[.65rem] max-md:grid-cols-2 max-xs:grid-cols-1 [&_label]:grid [&_label]:gap-1 [&_label]:text-label [&_label]:leading-[1.4] [&_label]:text-muted">
      <label>{copy.start}<input className={inputStyle + " text-[1rem] text-ink"} type="time" name="start" value={start} onChange={event => setStart(event.target.value)} /></label>
      <label>{copy.end}<input className={inputStyle + " bg-soft! text-[1rem] text-muted"} type="time" name="end" readOnly value={validStep && start && endMinutes <= 1440 ? timeText(endMinutes % 1440) : ""} /></label>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5rem),1fr))] items-end gap-1"><label>{calendar.step}<select className={selectStyle + " text-[1rem] text-ink"} name="step" value={step} onChange={event => setStep(event.target.value)}>
        <option value="15">{calendar.step15}</option><option value="30">{calendar.step30}</option>
        <option value="60">{calendar.step60}</option><option value="custom">{calendar.customStep}</option>
      </select></label>
      {step === "custom" && <label>{calendar.minutes}<input className={inputStyle + " text-[1rem] text-ink"} type="number" name="minutes" inputMode="numeric" min={1} max={1440} step={1}
        value={manual} onChange={event => setManual(event.target.value)} aria-invalid={!validStep} aria-describedby={!validStep ? id : undefined} /></label>}
      </div>
      <button className={buttonStyle.normal} type="button" disabled={!start || Boolean(error) || times.length >= MAX_TIMES} onClick={() => {
        change([...times, { startMinutes, endMinutes }].sort((a, b) => a.startMinutes - b.startMinutes || a.endMinutes - b.endMinutes))
        setStart(endMinutes === 1440 ? "" : timeText(endMinutes))
      }}>{calendar.addTime}</button>
    </div>
    <p className="empty:hidden text-sm text-error-fg" id={id} aria-live="polite">{error}</p>
    <ul role="list" className="mt-[.55rem] flex flex-wrap gap-2">{times.map((time, index) => {
      const label = `${timeText(time.startMinutes)}–${timeText(time.endMinutes)}`
      return <li key={label}><button className={buttonStyle.chip} type="button" aria-label={`${label} ${copy.delete}`}
        onClick={() => change(times.filter((_, position) => position !== index))}>{label} ×</button></li>
    })}</ul>
  </div></CandidateSection>
}

export function ScheduleEditor({ form, change, fixedMode = false, afterTitle }: {
  form: FormDefinition; change: (form: FormDefinition) => void; fixedMode?: boolean; afterTitle?: ReactNode
}) {
  const [months, setMonths] = useState(() => form.dates.length
    ? [...new Set(form.dates.map(date => date.slice(0, 7)))].sort()
    : [initialCalendarMonth(undefined, new Date()).toISOString().slice(0, 7)])
  const [lastDates, setLastDates] = useState(form.dates)
  const rowAxis = form.axesSwapped ? copy.horizontal : copy.vertical
  const columnAxis = form.axesSwapped ? copy.vertical : copy.horizontal
  const [lastTimes, setLastTimes] = useState(form.mode === "allday" ? initialForm.times : form.times)
  function updateGrid(patch: Partial<FormDefinition>) {
    const next = { ...form, ...patch }
    const disabled = new Set(slots(form).filter(slot => slot.disabled).map(slot => slot.key))
    change({ ...next, disabledIndexes: slots(next).filter(slot => disabled.has(slot.key)).map(slot => slot.index) })
  }
  return <>
    <label className="grid max-w-[40rem] gap-[.35rem] text-label leading-[1.4] text-muted">{copy.title}<input className={inputStyle + " text-[1rem] text-ink"} name="title" autoComplete="off" required maxLength={100} value={form.title} onChange={event => change({ ...form, title: event.target.value })} /></label>
    {afterTitle}
    {!fixedMode && <ModeSelector mode={form.mode} onChange={mode => {
      if (form.mode !== "allday") setLastTimes(form.times)
      if (mode === "weekday") setLastDates(form.dates)
      updateGrid({
        mode, dates: mode === "weekday" ? [] : form.mode === "weekday" ? lastDates : form.dates, weekdays: [],
        times: mode === "allday" ? [] : form.mode === "allday" ? lastTimes : form.times,
        axesSwapped: mode === "allday" ? false : form.axesSwapped,
      })
    }} />}
    {form.mode !== "allday" && <label className={checkboxLabelStyle}>
      <input className="size-[1.1rem] flex-none accent-ink" type="checkbox" checked={form.axesSwapped} onChange={event => change({ ...form, axesSwapped: event.target.checked })} />{copy.axes}
    </label>}
    {form.mode === "weekday" ? <CandidateSection title={copy.weekdayAxis + rowAxis}><div className="flex flex-wrap gap-2">
      {fullWeekdays.map((label, value) => <label key={label} className="inline-flex min-h-11 cursor-pointer items-center gap-[.4rem] border border-line bg-paper px-[.65rem] py-[.3rem] text-sm">
        <input className="size-[1.1rem] flex-none accent-ink" type="checkbox" checked={form.weekdays.includes(value)} onChange={() => updateGrid({
          weekdays: form.weekdays.includes(value) ? form.weekdays.filter(day => day !== value) : [...form.weekdays, value].sort(),
        })} />{label}
      </label>)}
    </div></CandidateSection> : <CandidateSection title={form.mode === "allday" ? copy.dates : copy.dateAxis + rowAxis}>
      <CalendarPicker months={months} onMonthsChange={setMonths} dates={form.dates} onChange={dates => updateGrid({ dates })} />
    </CandidateSection>}
    {form.mode !== "allday" && <>
      <TimeEditor axis={copy.timesAxis + columnAxis} times={form.times} change={times => updateGrid({ times })} />
      {candidates(form).length > 0 && form.times.length > 0 && <section className="grid gap-2">
        <h2>{copy.candidateAvailability}</h2>
        <ScheduleGrid form={form} label={copy.candidateAvailability} render={slot => <button type="button" className={buttonStyle.cell + " text-[1.35rem] aria-pressed:bg-paper aria-pressed:font-bold aria-[pressed=false]:bg-soft aria-[pressed=false]:text-muted aria-[pressed=false]:enabled:hover:text-muted aria-[pressed=false]:bg-[repeating-linear-gradient(135deg,transparent_0_7px,#d6d5cc_7px_8px)]"} aria-pressed={!slot.disabled}
          aria-label={slot.label}
          onClick={() => change({ ...form, disabledIndexes: slot.disabled ? form.disabledIndexes.filter(index => index !== slot.index) : [...form.disabledIndexes, slot.index].sort((a, b) => a - b) })}>
          {slot.disabled ? answersCopy.no.mark : answersCopy.yes.mark}
        </button>} />
      </section>}
    </>}
  </>
}

export function AxisControl({ form, flipped, onChange }: {
  form: FormDefinition; flipped: boolean; onChange: (flipped: boolean) => void
}) {
  const axis = form.mode === "weekday" ? copy.weekdayAxis : copy.dateAxis
  return <div className="flex flex-wrap items-center gap-2"><label className={checkboxLabelStyle}><input className="size-[1.1rem] flex-none accent-ink" type="checkbox" checked={flipped} onChange={event => onChange(event.target.checked)} />{copy.axes}</label>
    <span>{axis}{flipped ? copy.horizontal : copy.vertical} · {copy.timesAxis}{flipped ? copy.vertical : copy.horizontal}</span>
  </div>
}
