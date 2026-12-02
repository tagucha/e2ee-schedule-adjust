import { buttonStyle } from "./controlStyles"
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
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-[.35rem]">
      <h3 id={id}>{monthLabel(year, index)}</h3>
      {onRemove && <button type="button" className={buttonStyle.normal + " min-w-11 p-2!"} aria-label={calendar.removeMonth(monthLabel(year, index))} onClick={onRemove}>
        <X size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>}
    </div>
    <div className="overflow-auto scroll-px-2 border border-line bg-paper focus-visible:-outline-offset-2 focus-visible:shadow-[inset_0_0_0_4px_var(--focus-inner)]" role="region" tabIndex={0} aria-labelledby={id}
      onFocus={event => {
        if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }}>
      <table className={`w-full min-w-[316px] border-collapse ${wide ? "table-auto [&_:is(th,td)]:min-w-[5.5rem]" : "table-fixed"} [&_:is(th,td)]:border [&_:is(th,td)]:border-line [&_:is(th,td)]:text-center [&_:is(th,td)]:text-xs [&_th]:py-1 [&_th]:font-normal [&_th]:text-muted [&_td>span]:grid [&_td>span]:min-h-11 [&_td>span]:place-content-center`}>
        <caption className="sr-only">{monthLabel(year, index)}</caption>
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
