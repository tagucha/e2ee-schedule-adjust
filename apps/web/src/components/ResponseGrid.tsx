import { useState } from "react"
import type { FormDefinition, ResponseBody } from "@sa/shared"
import { answersCopy, copy, countsLabel, countsMarks } from "../copy"
import { candidateLabel, candidates, choices, countAnswers, heatLevel, slots } from "../schedule/grid"
import type { Answer } from "../schedule/grid"
import { Dialog } from "./common"
import { ScheduleGrid } from "./ScheduleEditor"

export function AnswerGrid({ form, body, added, onChange }: {
  form: FormDefinition; body: ResponseBody; added: ReadonlySet<number>; onChange: (answers: ResponseBody["answers"], changed: number[]) => void
}) {
  const [flip, setFlip] = useState(form.axesSwapped)
  const [bulk, setBulk] = useState<Answer>("yes")
  const [candidate, setCandidate] = useState("")
  return <>
    <div className="actions">
      {form.mode !== "allday" && <label><input type="checkbox" checked={flip} onChange={event => setFlip(event.target.checked)} />{copy.axes}</label>}
      <Dialog title={copy.bulk} trigger={copy.bulk}>{close => <>
        {form.mode !== "allday" && <label>{copy.bulkTarget}
          <select value={candidate} onChange={event => setCandidate(event.target.value)}>
            <option value="">{copy.allCandidates}</option>
            {candidates(form).map(value => <option key={value} value={value}>{candidateLabel(value)}</option>)}
          </select>
        </label>}
        <fieldset><legend>{copy.bulk}</legend>{choices.map(choice => <label key={choice}>
          <input type="radio" name="bulk" checked={bulk === choice} onChange={() => setBulk(choice)} />{answersCopy[choice].label}
        </label>)}</fieldset>
        <button type="button" onClick={() => {
          const target = new Set(slots(form).filter(slot => !candidate || slot.key.split("/")[1] === candidate).map(slot => slot.index))
          onChange(body.answers.map((answer, index) => answer !== null && target.has(index) ? bulk : answer), [...target])
          close()
        }}>{copy.apply}</button>
      </>}</Dialog>
    </div>
    <ScheduleGrid form={form} flipped={flip} render={slot => {
      const current = body.answers[slot.index]
      if (!current) return <span>{copy.disabled}</span>
      return <button type="button" className={`answer-cell ${current} ${added.has(slot.index) ? "added" : ""}`}
        aria-label={`${slot.label} ${answersCopy[current].label}${added.has(slot.index) ? ` ${copy.candidateNew}` : ""}`}
        onClick={() => onChange(body.answers.map((answer, index) => index === slot.index ? choices[(choices.indexOf(current) + 1) % choices.length] : answer), [slot.index])}>
        {form.mode === "allday" && <span>{Number(form.dates[slot.index].slice(-2))} </span>}{answersCopy[current].mark}
      </button>
    }} />
  </>
}

export function ResultGrid({ form, responses }: { form: FormDefinition; responses: ResponseBody[] }) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set())
  const [flip, setFlip] = useState(form.axesSwapped)
  const active = responses.filter((_, index) => !hidden.has(index))
  return <>
    <fieldset><legend>{copy.respondents}</legend>
      <div className="actions"><button type="button" onClick={() => setHidden(new Set())}>{copy.all}</button>
        <button type="button" onClick={() => setHidden(new Set(responses.keys()))}>{copy.none}</button></div>
      {responses.map(({ name }, index) => <label key={index}><input type="checkbox" checked={!hidden.has(index)}
        onChange={event => {
          const next = new Set(hidden)
          if (event.target.checked) next.delete(index)
          else next.add(index)
          setHidden(next)
        }} />{name}</label>)}
    </fieldset>
    <div className="actions legend"><span>{copy.heatHigh}</span>{[4, 3, 2, 1, 0].map(level => <span className={`heat-${level}`} key={level} aria-hidden="true" />)}<span>{copy.heatLow}</span></div>
    {active.length === 0 && <p>{copy.noFilter}</p>}
    {form.mode !== "allday" && <label><input type="checkbox" checked={flip} onChange={event => setFlip(event.target.checked)} />{copy.axes}</label>}
    <ScheduleGrid form={form} flipped={flip} render={slot => {
      if (slot.disabled) return <span>{copy.disabled}</span>
      const counts = countAnswers(active, slot.index)
      return <div className={`result-cell heat-${heatLevel(counts)}`}>
        <Dialog title={`${slot.label} ${copy.resultDetail}`} trigger={form.mode === "allday" ? `${Number(form.dates[slot.index].slice(-2))} ${countsMarks(counts.yes, counts.maybe)}` : countsMarks(counts.yes, counts.maybe)}
          triggerLabel={`${slot.label} ${countsMarks(counts.yes, counts.maybe)} ${countsLabel(counts.yes, counts.maybe, counts.no)}`}>
          {() => <><p>{countsLabel(counts.yes, counts.maybe, counts.no)}</p>
            {choices.map(choice => <section key={choice}><h3>{answersCopy[choice].label}</h3>
              <ul>{active.flatMap((record, index) => record.answers[slot.index] === choice ? [<li key={index}>{record.name}</li>] : [])}</ul>
            </section>)}
          </>}
        </Dialog>
      </div>
    }} />
  </>
}
