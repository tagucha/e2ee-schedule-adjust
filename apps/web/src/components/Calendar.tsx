import { useId } from "react"
import type { ReactNode } from "react"
import { X } from "lucide-react"
import { calendar, monthLabel, weekdays } from "../copy"
import { calendarDays } from "../schedule/grid"

export function CalendarMonth({ month, wide = false, onRemove, render }: {
  month: string; wide?: boolean; onRemove?: () => void; render: (date: string) => ReactNode
}) {
  const id = useId()
  const [year, index] = month.split("-").map(Number)
  const days = calendarDays(year, index - 1)
  return <div className={wide ? "result-month" : "calendar-month"}>
    <div className="calendar-heading">
      <h3 id={id}>{monthLabel(year, index)}</h3>
      {onRemove && <button type="button" className="month-remove" aria-label={calendar.removeMonth(monthLabel(year, index))} onClick={onRemove}>
        <X size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>}
    </div>
    <div className="month-scroll" role="region" tabIndex={0} aria-labelledby={id}
      onFocus={event => {
        if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }}>
      <table className="calendar-table">
        <caption className="vh">{monthLabel(year, index)}</caption>
        <thead><tr>{weekdays.map(day => <th key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.ceil(days.length / 7) }, (_, week) => <tr key={week}>
          {weekdays.map((day, column) => {
            const date = days[week * 7 + column]
            return <td key={day}>{date && render(date)}</td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>
}
