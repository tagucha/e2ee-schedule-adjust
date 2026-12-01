import { useId } from "react"
import type { ReactNode } from "react"
import { monthLabel, weekdays } from "../copy"
import { calendarDays } from "../schedule/grid"

export function CalendarMonth({ month, wide = false, render }: {
  month: string; wide?: boolean; render: (date: string) => ReactNode
}) {
  const id = useId()
  const [year, index] = month.split("-").map(Number)
  const days = calendarDays(year, index - 1)
  return <div className={`month-scroll ${wide ? "result-month" : ""}`} role="region" tabIndex={0} aria-labelledby={id}
    onFocus={event => {
      if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
    }}>
    <table className="calendar-table">
      <caption id={id}>{monthLabel(year, index)}</caption>
      <thead><tr>{weekdays.map(day => <th key={day} scope="col">{day}</th>)}</tr></thead>
      <tbody>{Array.from({ length: Math.ceil(days.length / 7) }, (_, week) => <tr key={week}>
        {weekdays.map((day, column) => {
          const date = days[week * 7 + column]
          return <td key={day}>{date && render(date)}</td>
        })}
      </tr>)}</tbody>
    </table>
  </div>
}
