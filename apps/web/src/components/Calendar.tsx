import { MAX_DATES } from "@sa/shared"
import { buttonStyle, selectStyle } from "./controlStyles"
import { useId, useRef, useState } from "react"
import type { ReactNode } from "react"
import { X } from "lucide-react"
import { calendar, copy, monthLabel, selectedDates, weekdays } from "../copy"
import { calendarDays, candidateLabel, initialCalendarMonth } from "../schedule/grid"

export function CalendarMonth({ month, wide = false, onRemove, render }: {
  month: string; wide?: boolean; onRemove?: () => void; render: (date: string) => ReactNode
}) {
  const id = useId()
  const [year, index] = month.split("-").map(Number)
  const days = calendarDays(year, index - 1)
  const isPicker = Boolean(onRemove)
  // Keep grid lines inside the date buttons so borders do not reduce the 44px hit area.
  const cellStyle = isPicker
    ? "border-b border-line not-last:[&>button]:border-r [&>button]:border-line empty:not-last:shadow-[inset_-1px_0_var(--color-line)]"
    : "border-r border-b border-line last:border-r-0"
  return <div className={wide ? "grid min-w-0 gap-[.35rem]" : isPicker ? "min-w-0 border border-line bg-paper" : "min-w-0"}>
    <div className={`flex flex-wrap items-center justify-between gap-[.35rem] ${wide ? "" : isPicker ? "border-b border-line ps-[.6rem]" : "border-b border-line"}`}>
      <h3 id={id}>{monthLabel(year, index)}</h3>
      {onRemove && <button type="button" className="inline-grid size-11 cursor-pointer place-content-center border-0 bg-transparent enabled:hover:bg-soft" aria-label={calendar.removeMonth(monthLabel(year, index))} onClick={onRemove}>
        <X size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>}
    </div>
    <div className={`overflow-auto scroll-px-2 focus-visible:-outline-offset-2 focus-visible:shadow-[inset_0_0_0_4px_var(--focus-inner)] ${wide ? "border border-line bg-paper" : ""}`} role="region" tabIndex={0} aria-labelledby={id}
      onFocus={event => {
        if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }}>
      <table className={`w-full table-fixed border-collapse text-xs ${wide ? "min-w-[38.5rem] [&_td]:h-11 [&_td]:align-top" : "min-w-[308px]"} ${wide || isPicker ? "[&_tbody_tr:last-child_td]:border-b-0" : ""}`}>
        <caption className="sr-only">{monthLabel(year, index)}</caption>
        <thead><tr>{weekdays.map(day => <th className="border-b border-line py-1 text-center font-normal text-muted" key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.ceil(days.length / 7) }, (_, week) => <tr key={week}>
          {weekdays.map((day, column) => {
            const date = days[week * 7 + column]
            return <td className={cellStyle} key={day}>{date && render(date)}</td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>
}

function nextMonth(months: string[], current: Date) {
  const last = months.at(-1)
  if (!last) return [current.getUTCFullYear(), current.getUTCMonth() + 1]
  const [year, month] = last.split("-").map(Number)
  const next = year * 12 + month
  const first = current.getUTCFullYear() * 12 + current.getUTCMonth()
  const lastAllowed = (current.getUTCFullYear() + 5) * 12 + 11
  const clamped = Math.min(lastAllowed, Math.max(first, next))
  return [Math.floor(clamped / 12), clamped % 12 + 1]
}

export function CalendarPicker({ dates, onChange, months, onMonthsChange }: {
  dates: string[]; onChange: (dates: string[]) => void
  months: string[]; onMonthsChange: (months: string[]) => void
}) {
  const [current] = useState(() => initialCalendarMonth(undefined, new Date()))
  const [selection, setSelection] = useState(() => nextMonth(months, current))
  const [year, month] = selection
  const value = `${year}-${String(month).padStart(2, "0")}`
  const duplicate = months.includes(value)
  const id = useId()
  const statusId = `${id}-status`
  const yearSelect = useRef<HTMLSelectElement>(null)
  function changeMonths(next: string[]) {
    onMonthsChange(next)
    setSelection(nextMonth(next, current))
  }

  return <>
    <div className="flex min-w-0 flex-wrap items-end gap-2" role="group" aria-label={calendar.addMonth}>
      <div className="grid min-w-0 gap-1">
        <label className="text-label leading-[1.4] text-muted" htmlFor={`${id}-year`}>{calendar.year}</label>
        <select className={selectStyle} id={`${id}-year`} name="year" ref={yearSelect} value={year} aria-describedby={statusId}
          onChange={event => setSelection([Number(event.target.value), month])}>
          {Array.from({ length: 6 }, (_, index) => current.getUTCFullYear() + index).map(year =>
            <option key={year} value={year}>{year}{calendar.year}</option>)}
        </select>
      </div>
      <div className="grid min-w-0 gap-1">
        <label className="text-label leading-[1.4] text-muted" htmlFor={`${id}-month`}>{calendar.monthSelect}</label>
        <select className={selectStyle} id={`${id}-month`} name="month" value={month} aria-describedby={statusId}
          onChange={event => setSelection([year, Number(event.target.value)])}>
          {Array.from({ length: 12 }, (_, index) => index + 1).map(month =>
            <option key={month} value={month}>{month}{calendar.monthSelect}</option>)}
        </select>
      </div>
      <button className={buttonStyle.normal + " h-11"} type="button" aria-describedby={statusId} disabled={duplicate}
        onClick={() => changeMonths([...months, value].sort())}>{copy.add}</button>
    </div>
    <p className="empty:absolute text-sm text-muted" id={statusId} role="status" aria-live="polite">{duplicate ? calendar.duplicateMonth : ""}</p>
    {months.length === 0 ? <p className="text-label leading-[1.4] text-muted">{calendar.noMonths}</p> : <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] items-start gap-6">
      {months.map(value => <CalendarMonth key={value} month={value} onRemove={() => {
        changeMonths(months.filter(item => item !== value))
        onChange(dates.filter(date => !date.startsWith(value + "-")))
        yearSelect.current?.focus()
      }} render={date => {
        const selected = dates.includes(date)
        return <button className={buttonStyle.calendarCell + ` text-[1.05rem] text-muted aria-pressed:bg-paper aria-pressed:font-bold aria-pressed:text-ink
          aria-pressed:shadow-[inset_0_0_0_5px_var(--color-paper),inset_0_0_0_7px_var(--color-ink)]
          aria-pressed:focus-visible:shadow-[inset_0_0_0_5px_var(--focus-inner),inset_0_0_0_7px_var(--color-ink)]
          forced-colors:aria-pressed:outline-2 forced-colors:aria-pressed:-outline-offset-7 forced-colors:aria-pressed:outline-[CanvasText]
          forced-colors:aria-pressed:focus-visible:border-3 forced-colors:aria-pressed:focus-visible:border-[Highlight]`} type="button" aria-label={candidateLabel(date)} aria-pressed={selected} disabled={!selected && dates.length >= MAX_DATES}
          onClick={() => onChange(selected ? dates.filter(value => value !== date) : [...dates, date].sort())}>
          {Number(date.slice(-2))}
        </button>
      }} />)}
    </div>}
    <p className="text-label leading-[1.4] text-muted" role="status">{selectedDates(dates.length, MAX_DATES)}</p>
    {dates.length >= MAX_DATES && <p className="text-sm text-error-fg">{calendar.dateLimit}</p>}
  </>
}
