import { useState } from "react"
import type { FormDefinition, ResponseBody } from "@sa/shared"
import { answersCopy, copy, countsLabel, countsMarks, respondentCount, tallyLabel } from "../copy"
import { candidateLabel, choices, countAnswers, heatLevel, slots } from "../schedule/grid"
import type { Answer } from "../schedule/grid"
import { DialogActions, Modal } from "./common"
import { AxisControl, CalendarSlots, ScheduleGrid } from "./ScheduleEditor"

export function BulkAnswerDialog({ label, apply, onClose }: {
  label: string; apply: (choice: Answer) => void; onClose: () => void
}) {
  return <Modal title={`${label} ${copy.bulk}`} onClose={onClose} actions={close => <DialogActions close={close} />}>{close => <div className="choices">
    {choices.map(choice => <button key={choice} type="button" className={`answer-cell ${choice}`}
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
    if (!current) return <span className="una">{copy.unavailableCell}</span>
    return <button type="button" className={`answer-cell ${current} ${added.has(slot.index) ? "added" : ""}`}
      aria-label={`${slot.label} ${answersCopy[current].label}${added.has(slot.index) ? ` ${copy.candidateNew}` : ""}`}
      onClick={() => onChange(body.answers.map((answer, index) => index === slot.index ? choices[(choices.indexOf(current) + 1) % choices.length] : answer), [slot.index])}>
      {form.mode === "allday" && <span className="cell-day">{Number(form.dates[slot.index].slice(-2))}</span>}
      {answersCopy[current].mark}
    </button>
  }
  return <>
    <ul className="actions answer-legend">{choices.map(choice => <li key={choice}>
      <b className={`answer-cell ${choice}`} aria-hidden="true">{answersCopy[choice].mark}</b> {choice === "maybe" ? copy.maybeLegend : answersCopy[choice].label}
    </li>)}</ul>
    {form.mode === "allday" ? <CalendarSlots form={form} render={render} /> : <>
      <ScheduleGrid form={form} render={render} renderBulk={(candidate, cells) => {
        const label = candidateLabel(candidate)
        const indexes = cells.filter(cell => !cell.disabled).map(cell => cell.index)
        return <button type="button" className="bulk" disabled={!indexes.length} aria-label={`${label} ${copy.bulk}`} onClick={event => {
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

export function ResultDetailDialog({ slot, responses, onClose }: {
  slot: ReturnType<typeof slots>[number]; responses: ResponseBody[]; onClose: () => void
}) {
  const counts = countAnswers(responses, slot.index)
  return <Modal title={`${slot.label} ${copy.resultDetail}`} onClose={onClose} lightDismiss actions={close => <DialogActions close={close} label={copy.close} />}>
    {() => <><p>{countsLabel(counts.yes, counts.maybe, counts.no)}</p>
      <ul className="result-respondents">{responses.map(({ name, answers }, index) => {
        const answer = answers[slot.index]
        return answer && <li key={index}><span>{name}</span><span role="img" aria-label={answersCopy[answer].label}
          className={`answer-cell ${answer}`}>{answersCopy[answer].mark}</span></li>
      })}</ul></>}
  </Modal>
}

export function RespondentFilter({ responses, hidden, setHidden }: {
  responses: ResponseBody[]; hidden: ReadonlySet<number>; setHidden: (next: ReadonlySet<number>) => void
}) {
  return <section className="side respondents" aria-label={copy.respondents}>
    <div className="respondent-heading"><h2>{copy.respondents}</h2><span className="lbl">{respondentCount(responses.length - hidden.size, responses.length)}</span></div>
    <div className="actions"><button type="button" onClick={() => setHidden(new Set())}>{copy.all}</button>
      <button type="button" onClick={() => setHidden(new Set(responses.keys()))}>{copy.none}</button></div>
    {responses.map(({ name }, index) => <label key={index}><input type="checkbox" role="switch" checked={!hidden.has(index)}
      onChange={event => {
        const next = new Set(hidden)
        if (event.target.checked) next.delete(index)
        else next.add(index)
        setHidden(next)
      }} /><span>{name}</span></label>)}
  </section>
}

export function ResultGrid({ form, responses }: { form: FormDefinition; responses: ResponseBody[] }) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [flip, setFlip] = useState(form.axesSwapped)
  const [detail, setDetail] = useState<ReturnType<typeof slots>[number]>()
  const active = responses.filter((_, index) => !hidden.has(index))
  const isCalendar = form.mode === "allday"
  function render(slot: ReturnType<typeof slots>[number]) {
    if (slot.disabled) return <span className="una">{copy.unavailableCell}</span>
    const counts = countAnswers(active, slot.index)
    const marks = countsMarks(counts.yes, counts.maybe)
    const day = isCalendar ? Number(form.dates[slot.index].slice(-2)) : undefined
    const label = day ? `${day} ${marks} · ${slot.label}` : `${slot.label} ${marks}`
    return <div className={`result-cell heat-${heatLevel(counts)}`}>
      <button type="button"
        aria-label={`${label} ${countsLabel(counts.yes, counts.maybe, counts.no)}`}
        onClick={event => { event.currentTarget.focus(); setDetail(slot) }}>
        {day !== undefined && <span className="cell-day">{day}</span>}
        <span className="count-marks">{marks}</span>
      </button>
    </div>
  }
  return <div className="result-layout">
    <div className="result-main">
      <div className="bar">
        <div className="actions"><h2>{copy.results}</h2><span className="lbl" role="status">{tallyLabel(active.length)}</span></div>
        <div className="legend actions"><span>{copy.heatHigh}</span>{[4, 3, 2, 1, 0].map(level => <span className={`heat-${level}`} key={level} aria-hidden="true" />)}<span>{copy.heatLow}</span></div>
      </div>
      {active.length === 0 && <p>{copy.noFilter}</p>}
      {isCalendar ? <CalendarSlots form={form} render={render} wide /> : <>
        <AxisControl form={form} flipped={flip} onChange={setFlip} />
        <ScheduleGrid form={form} flipped={flip} render={render} />
      </>}
    </div>
    <RespondentFilter responses={responses} hidden={hidden} setHidden={setHidden} />
    {detail && <ResultDetailDialog slot={detail} responses={responses} onClose={() => setDetail(undefined)} />}
  </div>
}
