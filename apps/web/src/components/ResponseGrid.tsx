import { sharedCopy } from "../copy/shared"
import { buttonStyle } from "./controlStyles"
import { useState } from "react"
import type { FormDefinition, ResponseBody } from "@sa/shared"
import { answersCopy, copy, countsLabel, respondentCount, resultCellText, tallyLabel } from "../copy"
import { candidateLabel, choices, countAnswers, heatLevel, slots } from "../schedule/grid"
import type { Answer } from "../schedule/grid"
import { DialogActions, Modal } from "./common"
import { AxisControl, CalendarSlots, ScheduleGrid } from "./ScheduleEditor"

const answerColor = {
  yes: "bg-answer-yes",
  maybe: "bg-answer-maybe",
  no: "bg-answer-no text-paper",
}
const heatColors = ["bg-heat-0 text-paper", "bg-heat-1 text-paper", "bg-heat-2", "bg-heat-3", "bg-heat-4"]
const unavailableStyle = "grid min-h-11 place-content-center p-1 text-muted hatch"

export function BulkAnswerDialog({ label, apply, onClose }: {
  label: string; apply: (choice: Answer) => void; onClose: () => void
}) {
  const choiceButton = "grid min-h-20 cursor-pointer items-center justify-center gap-[.35rem] border border-line px-1 py-[.6rem] text-xs leading-[1.2] enabled:hover:bg-soft enabled:hover:text-ink [&>b]:text-[1.35rem]"
  return <Modal title={`${label} ${copy.bulk}`} onClose={onClose} actions={close => <DialogActions close={close} />}>{close => <div className="grid grid-cols-3 gap-2">
    {choices.map(choice => <button key={choice} type="button" className={`${choiceButton} ${answerColor[choice]}`}
      onClick={() => { apply(choice); close() }}><b>{answersCopy[choice].mark}</b><span>{answersCopy[choice].label}</span></button>)}
  </div>}</Modal>
}

export function AnswerGrid({ form, body, added, onChange }: {
  form: FormDefinition; body: ResponseBody; added: ReadonlySet<number>; onChange: (answers: ResponseBody["answers"], changed: number[]) => void
}) {
  const [bulk, setBulk] = useState<{ label: string; indexes: number[] }>()
  type Slot = ReturnType<typeof slots>[number]
  function render(slot: Slot) {
    const current = body.answers[slot.index]
    if (!current) return <span className={unavailableStyle}>{copy.unavailableCell}</span>
    return <button type="button" className={`${form.mode === "allday" ? buttonStyle.calendarCell : buttonStyle.cell} text-[1.35rem] font-bold ${answerColor[current]} ${added.has(slot.index) ? "shadow-[inset_0_0_0_2px_var(--color-warning-line),inset_0_0_0_4px_var(--color-warning-bg)]" : ""}`}
      aria-label={`${slot.label} ${answersCopy[current].label}${added.has(slot.index) ? ` ${copy.candidateNew}` : ""}`}
      onClick={() => onChange(body.answers.map((answer, index) => index === slot.index ? choices[(choices.indexOf(current) + 1) % choices.length] : answer), [slot.index])}>
      {form.mode === "allday" && <span className="text-xs">{Number(form.dates[slot.index].slice(-2))}</span>}
      {answersCopy[current].mark}
    </button>
  }
  return <>
    <ul role="list" className="flex flex-wrap items-center gap-x-4 gap-y-2 text-label text-muted">{choices.map(choice => <li key={choice}>
      <b className={`inline-grid size-[1.6rem] place-content-center border border-line ${choice === "no" ? answerColor.no : answerColor[choice] + " text-ink"}`} aria-hidden="true">{answersCopy[choice].mark}</b> {choice === "maybe" ? copy.maybeLegend : answersCopy[choice].label}
    </li>)}</ul>
    {form.mode === "allday" ? <CalendarSlots form={form} render={render} /> : <>
      <ScheduleGrid form={form} render={render} renderBulk={(candidate, cells) => {
        const label = candidateLabel(candidate)
        const indexes = cells.filter(cell => !cell.disabled).map(cell => cell.index)
        return <button type="button" className={`${buttonStyle.cell} ${buttonStyle.ghost}`} disabled={!indexes.length} aria-label={`${label} ${copy.bulk}`} onClick={event => {
          event.currentTarget.focus()
          setBulk({ label, indexes })
        }}>{copy.bulk}</button>
      }} />
    </>}
    {bulk && <BulkAnswerDialog label={bulk.label} onClose={() => setBulk(undefined)} apply={choice => {
      const indexes = new Set(bulk.indexes)
      onChange(body.answers.map((answer, index) => indexes.has(index) ? choice : answer), bulk.indexes)
    }} />}
  </>
}

export function ResultDetailDialog({ slot, responses, onClose, own }: {
  slot: ReturnType<typeof slots>[number]; responses: ResponseBody[]; own?: ResponseBody; onClose: () => void
}) {
  const counts = countAnswers(responses, slot.index)
  return <Modal title={`${slot.label} ${copy.resultDetail}`} onClose={onClose} lightDismiss actions={close => <DialogActions close={close} label={copy.close} />}>
    {() => <><p className="text-sm text-muted">{countsLabel(counts.yes, counts.maybe, counts.no)}</p>
      <ul role="list" className="border-t border-line">{responses.map((response, index) => {
        const answer = response.answers[slot.index]
        return answer && <li className="flex min-h-11 items-center justify-between gap-3 border-b border-line ps-2" key={index}><span>{response.name} {response === own && <OwnBadge />}</span><span role="img" aria-label={answersCopy[answer].label}
          className={`grid min-w-11 place-items-center self-stretch text-[1.2rem] font-bold ${answerColor[answer]}`}>{answersCopy[answer].mark}</span></li>
      })}</ul></>}
  </Modal>
}

export function RespondentFilter({ responses, hidden, setHidden, own, shared = false }: {
  responses: ResponseBody[]; own?: ResponseBody; shared?: boolean; hidden: ReadonlySet<number>; setHidden: (next: ReadonlySet<number>) => void
}) {
  const heading = shared ? sharedCopy.respondents : copy.respondents
  return <section className="grid grid-cols-1 border border-line bg-surface" aria-label={shared ? undefined : heading}>
    <div className="flex justify-between gap-2 px-3 py-[.6rem]"><h2>{heading}</h2><span className="text-label leading-[1.4] text-muted">{respondentCount(responses.length - hidden.size, responses.length)}</span></div>
    {!shared && <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-[.6rem] max-xs:[&>button]:px-2"><button className={buttonStyle.normal} type="button" onClick={() => setHidden(new Set())}>{copy.all}</button>
      <button className={buttonStyle.normal} type="button" onClick={() => setHidden(new Set(responses.keys()))}>{copy.none}</button></div>}
    <div className={shared ? "max-h-[26rem] overflow-auto overscroll-contain" : undefined} role={shared ? "region" : undefined} aria-label={shared ? heading : undefined} tabIndex={shared ? 0 : undefined}>
    {responses.map((response, index) => <label
      className="flex min-h-11 cursor-pointer flex-row-reverse items-center justify-between gap-[.4rem] border-t border-line px-3 has-[:focus-visible]:focus-ring-inset"
      key={index}>
      <input className="peer grid h-6 w-11 flex-none appearance-none items-center border border-line bg-paper p-0.5 accent-ink
        before:size-3 before:border before:border-ink before:bg-paper checked:justify-items-end checked:bg-ink checked:before:border-paper
        focus-visible:outline-none focus-visible:shadow-none
        forced-colors:w-5 forced-colors:appearance-auto forced-colors:before:content-none"
        type="checkbox" role="switch" checked={!hidden.has(index)}
      onChange={event => {
        const next = new Set(hidden)
        if (event.target.checked) next.delete(index)
        else next.add(index)
        setHidden(next)
      }} /><span className="peer-not-checked:line-through peer-not-checked:text-muted">{response.name} {response === own && <OwnBadge />}</span></label>)}
    </div>
  </section>
}

function OwnBadge() {
  return <span className="ms-1 whitespace-nowrap border border-line bg-soft px-1 text-xs text-muted">{sharedCopy.own}</span>
}

export function ResultGrid({ form, responses, own, shared = false }: { form: FormDefinition; responses: ResponseBody[]; own?: ResponseBody; shared?: boolean }) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [flip, setFlip] = useState(form.axesSwapped)
  const [detail, setDetail] = useState<ReturnType<typeof slots>[number]>()
  const active = responses.filter((_, index) => !hidden.has(index))
  const isCalendar = form.mode === "allday"
  function render(slot: ReturnType<typeof slots>[number]) {
    if (slot.disabled) return <span className={unavailableStyle}>{copy.unavailableCell}</span>
    const counts = countAnswers(active, slot.index)
    const day = isCalendar ? Number(form.dates[slot.index].slice(-2)) : undefined
    const heat = heatLevel(counts)
    const heatColor = heat === "empty" ? "bg-paper text-muted" : heatColors[heat]
    const style = isCalendar
      ? "inline-flex h-full min-h-11 w-full cursor-pointer scroll-mx-2 flex-col items-stretch justify-start gap-1 px-[.4rem] pt-[.3rem] pb-[.4rem] focus-visible:focus-ring-inset enabled:hover:bg-soft enabled:hover:text-ink"
      : buttonStyle.cell + " text-sm"
    const countStyle = isCalendar ? "inline-flex items-center" : "inline-flex items-center gap-0.5"
    const button = <button className={isCalendar ? `${style} ${heatColor}` : style} type="button"
      onClick={event => { event.currentTarget.focus(); setDetail(slot) }}>
      {day !== undefined && <span className="text-start text-xs leading-[1.4]" aria-hidden="true">{day}</span>}
      <span className={`relative flex items-center justify-center whitespace-nowrap tabular-nums leading-[1.4] ${isCalendar ? "gap-2 text-xs" : "gap-3"}`} data-slot="count-marks">
        <span className={countStyle}>
          <span className="sr-only">{slot.label} {resultCellText.yes}</span>
          <b aria-hidden="true">{answersCopy.yes.mark}</b>{counts.yes}
        </span>
        <span className={countStyle}>
          <span className="sr-only">{resultCellText.maybe}</span>
          <b aria-hidden="true">{answersCopy.maybe.mark}</b>{counts.maybe}
          <span className="sr-only">{resultCellText.detail}</span>
        </span>
      </span>
    </button>
    return isCalendar ? button : <div className={heatColor}>{button}</div>
  }
  return <div className="grid grid-cols-[minmax(0,1fr)_minmax(15rem,22%)] items-start gap-x-8 gap-y-6 tabular-nums @max-[850px]:grid-cols-1">
    <div className="grid grid-cols-1 gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line pb-2">
        <div className="flex flex-wrap items-center gap-2"><h2>{shared ? sharedCopy.results : copy.results}</h2><span className="text-label leading-[1.4] text-muted" role="status">{tallyLabel(active.length)}</span></div>
        <div className="flex flex-wrap items-center gap-[.35rem] text-xs text-muted"><span>{copy.heatHigh}</span>{["bg-heat-4", "bg-heat-3", "bg-heat-2", "bg-heat-1", "bg-heat-0"].map(level => <span className={`block h-[.9rem] w-5 border border-line ${level}`} key={level} aria-hidden="true" />)}<span>{copy.heatLow}</span></div>
      </div>
      {active.length === 0 && <p>{copy.noFilter}</p>}
      {isCalendar ? <CalendarSlots form={form} render={render} wide /> : <>
        <AxisControl form={form} flipped={flip} onChange={setFlip} />
        <ScheduleGrid form={form} flipped={flip} render={render} wide />
      </>}
    </div>
    <RespondentFilter responses={responses} own={own} shared={shared} hidden={hidden} setHidden={setHidden} />
    {detail && <ResultDetailDialog slot={detail} responses={responses} own={own} onClose={() => setDetail(undefined)} />}
  </div>
}
