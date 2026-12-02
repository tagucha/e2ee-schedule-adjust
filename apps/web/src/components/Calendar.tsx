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
  return <div className={wide ? "grid min-w-0 gap-[.35rem]" : "min-w-0"}>
    <div className={`flex flex-wrap items-center justify-between gap-[.35rem] ${wide ? "" : "border-b border-line"}`}>
      <h3 id={id}>{monthLabel(year, index)}</h3>
      {onRemove && <button type="button" className="inline-grid size-11 cursor-pointer place-content-center border-0 bg-transparent enabled:hover:bg-soft" aria-label={calendar.removeMonth(monthLabel(year, index))} onClick={onRemove}>
        <X size={16} strokeWidth={1.5} aria-hidden="true" />
      </button>}
    </div>
    <div className={`overflow-auto scroll-px-2 focus-visible:-outline-offset-2 focus-visible:shadow-[inset_0_0_0_4px_var(--focus-inner)] ${wide ? "border border-line bg-paper" : ""}`} role="region" tabIndex={0} aria-labelledby={id}
      onFocus={event => {
        if (event.target instanceof HTMLButtonElement) event.target.scrollIntoView({ block: "nearest", inline: "nearest" })
      }}>
      <table className={`w-full table-fixed border-collapse text-xs ${wide ? "min-w-[38.5rem] [&_th]:border-b [&_th]:border-line [&_td]:h-11 [&_td]:align-top [&_tbody_tr:last-child_td]:border-b-0" : "min-w-[308px]"}`}>
        <caption className="sr-only">{monthLabel(year, index)}</caption>
        <thead><tr>{weekdays.map(day => <th className="py-1 text-center font-normal text-muted" key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.ceil(days.length / 7) }, (_, week) => <tr key={week}>
          {weekdays.map((day, column) => {
            const date = days[week * 7 + column]
            return <td className="border-r border-b border-line last:border-r-0" key={day}>{date && render(date)}</td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </div>
}
