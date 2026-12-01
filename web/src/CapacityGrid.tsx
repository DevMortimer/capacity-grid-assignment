import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import {
  fetchCapacity,
  isAbortError,
  updatePersonWeeklyHours,
  type CapacityResponse,
  type PersonCapacity,
  type PersonResponse,
  type WeekBucket,
} from './capacityApi'
import { formatHours, formatShortDate, roundTo2 } from './dateUtils'

type Props = {
  from: string
  to: string
}

export type CellTier = 'over' | 'high' | 'normal' | 'zero'

export type CellMetrics = {
  allocated: number
  capacity: number
  delta: number
  fillRatio: number
  tier: CellTier
}

export function computeCellMetrics(
  weeklyHours: number,
  capacityRatio: number,
  allocatedRaw: number | undefined,
): CellMetrics {
  const capacity = roundTo2(weeklyHours * capacityRatio)
  const allocated = roundTo2(allocatedRaw ?? 0)
  const delta = roundTo2(allocated - capacity)

  let tier: CellTier
  let fillRatio: number
  if (allocated > capacity) {
    tier = 'over'
    fillRatio = 1
  } else if (allocated === 0) {
    tier = 'zero'
    fillRatio = 0
  } else if (capacity > 0 && allocated >= capacity * 0.85) {
    tier = 'high'
    fillRatio = Math.min(1, allocated / capacity)
  } else {
    tier = 'normal'
    fillRatio = capacity > 0 ? Math.min(1, allocated / capacity) : 0
  }

  return { allocated, capacity, delta, fillRatio, tier }
}

type PersonRowProps = {
  person: PersonCapacity
  weeks: WeekBucket[]
  onPersonUpdated: (updated: PersonResponse) => void
}

type PatchedPerson = {
  name: string
  weeklyHours: number
  seq: number
}

const PersonRow = memo(function PersonRow({
  person,
  weeks,
  onPersonUpdated,
}: PersonRowProps) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [errorKind, setErrorKind] = useState<'validation' | 'network' | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const restoreFocusRef = useRef(false)
  const mountedRef = useRef(true)
  const savedTimerRef = useRef<number | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current = false
      triggerRef.current?.focus()
    }
  }, [editing])

  const cells = useMemo(
    () =>
      weeks.map((week) => ({
        week,
        metrics: computeCellMetrics(
          person.weekly_hours,
          week.capacity_ratio,
          person.allocations[week.week_start],
        ),
      })),
    [person.allocations, person.weekly_hours, weeks],
  )

  const hasOver = cells.some((c) => c.metrics.tier === 'over')

  function startEdit() {
    setDraft(String(person.weekly_hours))
    setError(null)
    setErrorKind(null)
    setJustSaved(false)
    setEditing(true)
  }

  function cancelEdit() {
    if (saving) return
    restoreFocusRef.current = true
    setEditing(false)
    setError(null)
    setErrorKind(null)
  }

  async function submitEdit(e: FormEvent) {
    e.preventDefault()
    if (saving) return

    const trimmed = draft.trim()
    const parsed = Number(trimmed)
    if (trimmed === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > 168) {
      setError('Enter weekly hours between 0 and 168.')
      setErrorKind('validation')
      return
    }

    setSaving(true)
    setError(null)
    setErrorKind(null)

    try {
      const updated = await updatePersonWeeklyHours(person.id, parsed)
      onPersonUpdated(updated)
      if (mountedRef.current) {
        restoreFocusRef.current = true
        setSaving(false)
        setEditing(false)
        setError(null)
        setErrorKind(null)
        setJustSaved(true)
        if (savedTimerRef.current !== null) {
          window.clearTimeout(savedTimerRef.current)
        }
        savedTimerRef.current = window.setTimeout(() => {
          if (mountedRef.current) setJustSaved(false)
        }, 1400)
      }
    } catch (err) {
      if (mountedRef.current) {
        setSaving(false)
        setError(err instanceof Error ? err.message : 'Failed to save weekly hours')
        setErrorKind('network')
      }
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelEdit()
    }
  }

  const rowClassName = [
    'person-row',
    hasOver ? 'person-row-over' : '',
    justSaved ? 'person-row-saved' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <tr className={rowClassName}>
      <th scope="row" className="col-person">
        <div className="person-cell">
          <div className="person-header">
            <span className="person-name-wrap">
              <span
                className={hasOver ? 'person-dot person-dot-over' : 'person-dot'}
                aria-hidden="true"
              />
              <span className="person-name" dir="auto" title={person.name}>
                {person.name}
              </span>
            </span>
            {!editing && (
              <button
                ref={triggerRef}
                type="button"
                className={
                  justSaved ? 'capacity-trigger capacity-trigger-saved' : 'capacity-trigger'
                }
                onClick={startEdit}
                aria-label={`Edit weekly hours for ${person.name}, currently ${formatHours(person.weekly_hours)}h/wk`}
              >
                <span>{formatHours(person.weekly_hours)}h/wk</span>
                <svg
                  className="edit-icon"
                  viewBox="0 0 12 12"
                  width="11"
                  height="11"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M8.5 1.75 10.25 3.5 4.25 9.5 2 10l.5-2.25 6-6Z" />
                </svg>
              </button>
            )}
          </div>

          {editing && (
            <form
              className="capacity-editor"
              onSubmit={submitEdit}
              onKeyDown={handleKeyDown}
              noValidate
            >
              <div className="capacity-editor-controls">
                <input
                  ref={inputRef}
                  type="number"
                  min={0}
                  max={168}
                  step={0.5}
                  value={draft}
                  disabled={saving}
                  aria-label={`Weekly hours for ${person.name}`}
                  className="capacity-input"
                  onChange={(e) => {
                    setDraft(e.target.value)
                    if (errorKind === 'validation') {
                      setError(null)
                      setErrorKind(null)
                    }
                  }}
                />
                <span className="capacity-unit">h/wk</span>
                <button type="submit" className="btn btn-sm btn-primary" disabled={saving}>
                  {saving ? 'Saving…' : errorKind === 'network' ? 'Retry' : 'Save'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={cancelEdit}
                  disabled={saving}
                >
                  Cancel
                </button>
              </div>
              {error && (
                <div className="row-edit-error" role="alert" aria-live="polite">
                  {error}
                </div>
              )}
            </form>
          )}
        </div>
      </th>

      {cells.map(({ week, metrics }) => (
        <td
          key={week.week_start}
          className={`cell cell-${metrics.tier}`}
          data-tier={metrics.tier}
        >
          <div className="cell-stack">
            <div className="cell-top">
              <span className="cell-ratio">
                <span className="cell-alloc">{formatHours(metrics.allocated)}</span>
                <span className="cell-sep"> / </span>
                <span className="cell-cap">{formatHours(metrics.capacity)}h</span>
              </span>
              {metrics.tier === 'over' && (
                <span className="delta-badge">+{formatHours(metrics.delta)}h</span>
              )}
            </div>
            <div className="meter-track" aria-hidden="true">
              <div
                className={`meter-fill meter-fill-${metrics.tier}`}
                style={{ '--fill': metrics.fillRatio } as CSSProperties}
              />
            </div>
          </div>
        </td>
      ))}
    </tr>
  )
})

export function CapacityGrid({ from, to }: Props) {
  const [data, setData] = useState<CapacityResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [overOnly, setOverOnly] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)

  const loadMoreControllerRef = useRef<AbortController | null>(null)
  const seqRef = useRef(0)
  const patchedPeopleRef = useRef<Map<number, PatchedPerson>>(new Map())

  const reconcilePatchedPeople = useCallback(
    (people: PersonCapacity[], fetchStartSeq: number, pruneOlder: boolean): PersonCapacity[] => {
      const patches = patchedPeopleRef.current
      if (patches.size === 0) return people

      const reconciled = people.map((person) => {
        const entry = patches.get(person.id)
        if (entry && entry.seq > fetchStartSeq) {
          return { ...person, name: entry.name, weekly_hours: entry.weeklyHours }
        }
        return person
      })

      if (pruneOlder) {
        for (const [id, entry] of patches) {
          if (entry.seq <= fetchStartSeq) {
            patches.delete(id)
          }
        }
      }

      return reconciled
    },
    [],
  )

  useEffect(() => {
    const controller = new AbortController()
    loadMoreControllerRef.current?.abort()
    loadMoreControllerRef.current = null

    setLoading(true)
    setLoadingMore(false)
    setLoadError(null)

    const fetchStartSeq = seqRef.current

    fetchCapacity({ from, to, signal: controller.signal })
      .then((res) => {
        if (controller.signal.aborted) return
        setData({
          ...res,
          people: reconcilePatchedPeople(res.people, fetchStartSeq, true),
        })
        setLoading(false)
      })
      .catch((err) => {
        if (isAbortError(err) || controller.signal.aborted) return
        setLoadError(err instanceof Error ? err.message : 'Failed to load capacity')
        setLoading(false)
      })

    return () => {
      controller.abort()
    }
  }, [from, to, reloadNonce, reconcilePatchedPeople])

  const handlePersonUpdated = useCallback((updated: PersonResponse) => {
    seqRef.current += 1
    patchedPeopleRef.current.set(updated.id, {
      name: updated.name,
      weeklyHours: updated.weekly_hours,
      seq: seqRef.current,
    })
    setData((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        people: prev.people.map((person) =>
          person.id === updated.id
            ? { ...person, name: updated.name, weekly_hours: updated.weekly_hours }
            : person,
        ),
      }
    })
  }, [])

  async function handleLoadMore() {
    if (!data || !data.page.has_more || data.page.next_cursor === null) return
    if (loading || loadingMore) return

    loadMoreControllerRef.current?.abort()
    const controller = new AbortController()
    loadMoreControllerRef.current = controller

    setLoadingMore(true)
    setLoadError(null)

    const fetchStartSeq = seqRef.current

    try {
      const next = await fetchCapacity({
        from: data.range.from,
        to: data.range.to,
        cursor: data.page.next_cursor,
        limit: data.page.limit,
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      const reconciledNext = reconcilePatchedPeople(next.people, fetchStartSeq, false)
      setData((prev) => {
        if (!prev) return { ...next, people: reconciledNext }
        const seen = new Set(prev.people.map((p) => p.id))
        const appended = reconciledNext.filter((p) => !seen.has(p.id))
        return {
          ...prev,
          people: [...prev.people, ...appended],
          page: next.page,
        }
      })
      setLoadingMore(false)
    } catch (err) {
      if (isAbortError(err) || controller.signal.aborted) return
      setLoadError(err instanceof Error ? err.message : 'Failed to load more people')
      setLoadingMore(false)
    }
  }

  const summary = useMemo(() => {
    if (!data) {
      return { overPeopleCount: 0, overCellsCount: 0, overPersonIds: new Set<number>() }
    }
    let overCellsCount = 0
    const overPersonIds = new Set<number>()

    for (const person of data.people) {
      let personOver = false
      for (const week of data.weeks) {
        const metrics = computeCellMetrics(
          person.weekly_hours,
          week.capacity_ratio,
          person.allocations[week.week_start],
        )
        if (metrics.tier === 'over') {
          overCellsCount += 1
          personOver = true
        }
      }
      if (personOver) {
        overPersonIds.add(person.id)
      }
    }

    return {
      overPeopleCount: overPersonIds.size,
      overCellsCount,
      overPersonIds,
    }
  }, [data])

  const visiblePeople = useMemo(() => {
    if (!data) return []
    if (!overOnly) return data.people
    return data.people.filter((person) => summary.overPersonIds.has(person.id))
  }, [data, overOnly, summary.overPersonIds])

  if (!data && loading) {
    return (
      <div className="ledger-frame">
        <p className="grid-state" role="status" aria-live="polite">
          Loading capacity…
        </p>
      </div>
    )
  }

  if (!data && loadError) {
    return (
      <div className="grid-error" role="alert">
        <span>{loadError}</span>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setReloadNonce((n) => n + 1)}
        >
          Retry
        </button>
      </div>
    )
  }

  if (!data) return null

  return (
    <section className="capacity-section" aria-label="Team capacity grid">
      <div className="ledger-frame">
        <div className="summary-strip">
          <div className="summary-metrics">
            <span className="summary-stat">
              <strong>
                {data.people.length}
                {data.page.has_more ? '+' : ''}
              </strong>{' '}
              people
            </span>
            <span className="summary-sep" aria-hidden="true">
              /
            </span>
            <span
              className={
                summary.overPeopleCount > 0
                  ? 'summary-stat summary-stat-over'
                  : 'summary-stat'
              }
            >
              <strong>{summary.overPeopleCount}</strong> over-allocated ({summary.overCellsCount}{' '}
              {summary.overCellsCount === 1 ? 'cell' : 'cells'})
            </span>

            <button
              type="button"
              className={overOnly ? 'chip chip-active' : 'chip'}
              aria-pressed={overOnly}
              onClick={() => setOverOnly((prev) => !prev)}
            >
              <span className="chip-dot" aria-hidden="true" />
              Over-allocated only ({summary.overPeopleCount})
            </button>

            {loading && (
              <span className="sync-status" role="status" aria-live="polite">
                Updating…
              </span>
            )}
          </div>

          <div className="legend" aria-label="Utilization legend">
            <span className="legend-item">
              <span className="legend-bar swatch-normal" aria-hidden="true" />
              Normal
            </span>
            <span className="legend-item">
              <span className="legend-bar swatch-high" aria-hidden="true" />
              85–100%
            </span>
            <span className="legend-item">
              <span className="legend-bar swatch-over" aria-hidden="true" />
              Over
            </span>
          </div>
        </div>

        {loadError && (
          <div className="grid-error grid-error-inline" role="alert">
            <span>{loadError}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Retry
            </button>
          </div>
        )}

        {visiblePeople.length === 0 ? (
          <div className="empty-state">
            <p>
              {overOnly
                ? 'No over-allocated people in this range.'
                : 'No people found.'}
            </p>
            {overOnly && (
              <button type="button" className="btn btn-sm" onClick={() => setOverOnly(false)}>
                Show all people
              </button>
            )}
          </div>
        ) : (
          <div
            className={loading ? 'grid-scroll grid-scroll-updating' : 'grid-scroll'}
            tabIndex={0}
            aria-label="Scrollable capacity table"
          >
            <table className="capacity-table">
              <thead>
                <tr>
                  <th scope="col" className="col-person col-corner">
                    Person / Capacity
                  </th>
                  {data.weeks.map((week) => (
                    <th
                      key={week.week_start}
                      scope="col"
                      className={
                        week.workdays < 5 ? 'col-week col-week-partial' : 'col-week'
                      }
                    >
                      <div className="week-head-top">
                        <span className="week-date">{formatShortDate(week.week_start)}</span>
                        {week.workdays < 5 && (
                          <span
                            className="week-partial"
                            title={`${week.workdays} of 5 workdays in range`}
                          >
                            ({week.workdays}d)
                          </span>
                        )}
                      </div>
                      <div className="week-iso">{week.iso_week}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visiblePeople.map((person) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    weeks={data.weeks}
                    onPersonUpdated={handlePersonUpdated}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data.page.has_more && (
          <div className="pagination-bar">
            <button
              type="button"
              className="btn"
              onClick={handleLoadMore}
              disabled={loading || loadingMore}
            >
              {loadingMore ? 'Loading more…' : 'Load more people'}
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
