import { useState } from 'react'
import { CapacityGrid } from './CapacityGrid'
import {
  DEFAULT_FROM,
  DEFAULT_TO,
  SPAN_PRESETS,
  activeSpanPreset,
  applySpanPreset,
  inclusiveDays,
  parseISODateUTC,
  shiftRange,
  validateDateRange,
  type SpanPreset,
} from './dateUtils'

export function App() {
  const [fromInput, setFromInput] = useState(DEFAULT_FROM)
  const [toInput, setToInput] = useState(DEFAULT_TO)
  const [committedRange, setCommittedRange] = useState({
    from: DEFAULT_FROM,
    to: DEFAULT_TO,
  })

  const rangeError = validateDateRange(fromInput, toInput)
  const activePreset = rangeError === null ? activeSpanPreset(fromInput, toInput) : null
  const isDefault = fromInput === DEFAULT_FROM && toInput === DEFAULT_TO
  const spanDays = inclusiveDays(committedRange.from, committedRange.to)

  function updateRange(nextFrom: string, nextTo: string) {
    setFromInput(nextFrom)
    setToInput(nextTo)
    if (validateDateRange(nextFrom, nextTo) === null) {
      setCommittedRange({ from: nextFrom, to: nextTo })
    }
  }

  function handleStepWeeks(deltaWeeks: number) {
    if (rangeError !== null) return
    const shifted = shiftRange(fromInput, toInput, deltaWeeks * 7)
    updateRange(shifted.from, shifted.to)
  }

  function handlePreset(weeks: SpanPreset) {
    const baseFrom = parseISODateUTC(fromInput) ? fromInput : committedRange.from
    const nextTo = applySpanPreset(baseFrom, weeks)
    updateRange(baseFrom, nextTo)
  }

  function handleReset() {
    updateRange(DEFAULT_FROM, DEFAULT_TO)
  }

  return (
    <main className="page">
      <header className="masthead">
        <div className="masthead-top">
          <div className="title-block">
            <span className="eyebrow">Resource Ledger</span>
            <div className="title-row">
              <h1>Team capacity</h1>
              <span className="range-pill">
                <span className="range">{committedRange.from} – {committedRange.to}</span>
                {spanDays !== null && (
                  <span className="range-days">{spanDays}d</span>
                )}
              </span>
            </div>
          </div>

          <div className="toolbar" role="region" aria-label="Date range controls">
            <div className="segmented" role="group" aria-label="Week navigation">
              <button
                type="button"
                className="seg-btn"
                onClick={() => handleStepWeeks(-1)}
                disabled={rangeError !== null}
              >
                ← Prev week
              </button>
              <button
                type="button"
                className="seg-btn"
                onClick={() => handleStepWeeks(1)}
                disabled={rangeError !== null}
              >
                Next week →
              </button>
            </div>

            <div className="date-inputs">
              <label className="date-field">
                <span>From</span>
                <input
                  type="date"
                  aria-label="From date"
                  value={fromInput}
                  onChange={(e) => updateRange(e.target.value, toInput)}
                />
              </label>
              <span className="date-sep" aria-hidden="true">→</span>
              <label className="date-field">
                <span>To</span>
                <input
                  type="date"
                  aria-label="To date"
                  value={toInput}
                  onChange={(e) => updateRange(fromInput, e.target.value)}
                />
              </label>
            </div>

            <div className="toolbar-end">
              <div className="segmented" role="group" aria-label="Range presets">
                {SPAN_PRESETS.map((weeks) => (
                  <button
                    key={weeks}
                    type="button"
                    className={activePreset === weeks ? 'seg-btn seg-btn-active' : 'seg-btn'}
                    aria-pressed={activePreset === weeks}
                    onClick={() => handlePreset(weeks)}
                  >
                    {weeks}w
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-reset"
                onClick={handleReset}
                disabled={isDefault}
              >
                Reset
              </button>
            </div>
          </div>
        </div>

        {rangeError !== null && (
          <p className="toolbar-error" role="alert">
            {rangeError}
          </p>
        )}
      </header>

      <CapacityGrid from={committedRange.from} to={committedRange.to} />
    </main>
  )
}
