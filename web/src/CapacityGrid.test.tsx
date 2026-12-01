import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { CapacityGrid } from './CapacityGrid'
import type { CapacityResponse } from './capacityApi'
import {
  addDays,
  applySpanPreset,
  formatShortDate,
  parseISODateUTC,
  validateDateRange,
} from './dateUtils'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const FIXTURE_WEEKS = [
  {
    week_start: '2025-12-29',
    iso_week: '2026-W01',
    effective_from: '2025-12-29',
    effective_to: '2026-01-02',
    workdays: 5,
    capacity_ratio: 1,
  },
  {
    week_start: '2026-01-05',
    iso_week: '2026-W02',
    effective_from: '2026-01-05',
    effective_to: '2026-01-09',
    workdays: 5,
    capacity_ratio: 1,
  },
  {
    week_start: '2026-01-12',
    iso_week: '2026-W03',
    effective_from: '2026-01-12',
    effective_to: '2026-01-16',
    workdays: 5,
    capacity_ratio: 1,
  },
]

function makeFixtureResponse(overrides: Partial<CapacityResponse> = {}): CapacityResponse {
  return {
    range: { from: '2025-12-29', to: '2026-01-16' },
    weeks: FIXTURE_WEEKS,
    people: [
      {
        id: 1,
        name: 'Ana Silva',
        weekly_hours: 40,
        allocations: { '2025-12-29': 40, '2026-01-05': 24 },
      },
      {
        id: 4,
        name: 'Dee Okafor',
        weekly_hours: 40,
        allocations: { '2026-01-05': 45, '2026-01-12': 40 },
      },
      {
        id: 5,
        name: 'Eli Nakamura',
        weekly_hours: 0,
        allocations: { '2026-01-05': 20 },
      },
    ],
    page: { limit: 500, next_cursor: null, has_more: false },
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('dateUtils', () => {
  it('handles UTC date math, presets, and range bounds without local timezone drift', () => {
    expect(addDays('2025-12-29', -7)).toBe('2025-12-22')
    expect(addDays('2024-02-26', 7)).toBe('2024-03-04')
    expect(applySpanPreset('2025-12-29', 3)).toBe('2026-01-16')
    expect(applySpanPreset('2025-12-29', 6)).toBe('2026-02-06')
    expect(formatShortDate('2025-12-29')).toBe('Dec 29')
    expect(parseISODateUTC('2026-02-30')).toBeNull()
    expect(validateDateRange('2026-01-10', '2026-01-05')).toMatch(/before end date/i)
    expect(validateDateRange('2025-01-01', '2027-01-01')).toBeNull()
    expect(validateDateRange('2025-01-01', '2027-01-02')).toMatch(/731 days/i)
  })
})

describe('CapacityGrid', () => {
  it('renders fixture personas including 0h capacity without NaN/Infinity and filters over-allocated rows', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(makeFixtureResponse()))

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)

    await screen.findByText('Ana Silva')

    const anaRow = screen.getByText('Ana Silva').closest('tr')!
    const anaCells = within(anaRow).getAllByRole('cell')
    expect(anaCells[0]).toHaveTextContent('40 / 40h')
    expect(anaCells[0]).toHaveAttribute('data-tier', 'high')
    expect(anaCells[1]).toHaveTextContent('24 / 40h')
    expect(anaCells[1]).toHaveAttribute('data-tier', 'normal')
    expect(anaCells[2]).toHaveTextContent('0 / 40h')
    expect(anaCells[2]).toHaveAttribute('data-tier', 'zero')

    const deeRow = screen.getByText('Dee Okafor').closest('tr')!
    const deeCells = within(deeRow).getAllByRole('cell')
    expect(deeCells[1]).toHaveTextContent('45 / 40h')
    expect(deeCells[1]).toHaveTextContent('+5h')
    expect(deeCells[1]).toHaveAttribute('data-tier', 'over')
    expect(deeCells[2]).toHaveTextContent('40 / 40h')
    expect(deeCells[2]).toHaveAttribute('data-tier', 'high')

    const eliRow = screen.getByText('Eli Nakamura').closest('tr')!
    const eliCells = within(eliRow).getAllByRole('cell')
    expect(eliCells[0]).toHaveTextContent('0 / 0h')
    expect(eliCells[0]).toHaveAttribute('data-tier', 'zero')
    expect(eliCells[1]).toHaveTextContent('20 / 0h')
    expect(eliCells[1]).toHaveTextContent('+20h')
    expect(eliCells[1]).toHaveAttribute('data-tier', 'over')
    expect(document.body.textContent).not.toMatch(/NaN|Infinity/)

    const filterBtn = screen.getByRole('button', { name: 'Over-allocated only (2)' })
    fireEvent.click(filterBtn)
    expect(screen.queryByText('Ana Silva')).not.toBeInTheDocument()
    expect(screen.getByText('Dee Okafor')).toBeInTheDocument()
    expect(screen.getByText('Eli Nakamura')).toBeInTheDocument()
  })

  it('prorates partial-week capacity and renders partial workday header badges', async () => {
    const partialResponse: CapacityResponse = {
      range: { from: '2026-01-07', to: '2026-01-13' },
      weeks: [
        {
          week_start: '2026-01-05',
          iso_week: '2026-W02',
          effective_from: '2026-01-07',
          effective_to: '2026-01-09',
          workdays: 3,
          capacity_ratio: 0.6,
        },
        {
          week_start: '2026-01-12',
          iso_week: '2026-W03',
          effective_from: '2026-01-12',
          effective_to: '2026-01-13',
          workdays: 2,
          capacity_ratio: 0.4,
        },
        {
          week_start: '2026-01-19',
          iso_week: '2026-W04',
          effective_from: null,
          effective_to: null,
          workdays: 0,
          capacity_ratio: 0,
        },
      ],
      people: [
        {
          id: 1,
          name: 'Ana Silva',
          weekly_hours: 40,
          allocations: { '2026-01-05': 25, '2026-01-12': 16 },
        },
      ],
      page: { limit: 500, next_cursor: null, has_more: false },
    }

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(partialResponse))
    render(<CapacityGrid from="2026-01-07" to="2026-01-13" />)

    await screen.findByText('Ana Silva')
    expect(screen.getByText('(3d)')).toBeInTheDocument()
    expect(screen.getByText('(2d)')).toBeInTheDocument()
    expect(screen.getByText('(0d)')).toBeInTheDocument()

    const anaCells = within(screen.getByText('Ana Silva').closest('tr')!).getAllByRole('cell')
    expect(anaCells[0]).toHaveTextContent('25 / 24h')
    expect(anaCells[0]).toHaveTextContent('+1h')
    expect(anaCells[0]).toHaveAttribute('data-tier', 'over')
    expect(anaCells[1]).toHaveTextContent('16 / 16h')
    expect(anaCells[1]).toHaveAttribute('data-tier', 'high')
    expect(anaCells[2]).toHaveTextContent('0 / 0h')
    expect(anaCells[2]).toHaveAttribute('data-tier', 'zero')
  })

  it('patches only the edited person on inline save without refetching GET /api/capacity', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/capacity')) {
        return jsonResponse(makeFixtureResponse())
      }
      if (url === '/api/people/1' && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { weekly_hours: number }
        expect(body.weekly_hours).toBe(32)
        return jsonResponse({ id: 1, name: 'Ana Silva', weekly_hours: 32 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Silva')

    expect(screen.getByRole('button', { name: 'Over-allocated only (2)' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i }))
    const input = screen.getByLabelText('Weekly hours for Ana Silva')
    fireEvent.change(input, { target: { value: '32' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByLabelText('Weekly hours for Ana Silva')).not.toBeInTheDocument()
    })

    const anaCells = within(screen.getByText('Ana Silva').closest('tr')!).getAllByRole('cell')
    expect(anaCells[0]).toHaveTextContent('40 / 32h')
    expect(anaCells[0]).toHaveTextContent('+8h')
    expect(anaCells[0]).toHaveAttribute('data-tier', 'over')
    expect(screen.getByRole('button', { name: 'Over-allocated only (3)' })).toBeInTheDocument()

    const capacityCalls = fetchMock.mock.calls.filter(([u]) => String(u).startsWith('/api/capacity'))
    expect(capacityCalls).toHaveLength(1)
  })

  it('preserves draft and committed cells on failed PATCH and recovers on Retry', async () => {
    let patchAttempts = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/capacity')) {
        return jsonResponse(makeFixtureResponse())
      }
      if (url === '/api/people/4' && init?.method === 'PATCH') {
        patchAttempts += 1
        if (patchAttempts === 1) {
          return jsonResponse({ error: 'database temporarily unavailable' }, 503)
        }
        return jsonResponse({ id: 4, name: 'Dee Okafor', weekly_hours: 50 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Dee Okafor')

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Dee Okafor/i }))
    const input = screen.getByLabelText('Weekly hours for Dee Okafor')
    fireEvent.change(input, { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await screen.findByRole('alert')
    expect(screen.getByRole('alert')).toHaveTextContent('database temporarily unavailable')
    expect(screen.getByLabelText('Weekly hours for Dee Okafor')).toHaveValue(50)

    const deeCellsDuringFailure = within(screen.getByText('Dee Okafor').closest('tr')!).getAllByRole('cell')
    expect(deeCellsDuringFailure[1]).toHaveTextContent('45 / 40h')
    expect(deeCellsDuringFailure[1]).toHaveAttribute('data-tier', 'over')

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => {
      expect(screen.queryByLabelText('Weekly hours for Dee Okafor')).not.toBeInTheDocument()
    })

    const deeCellsAfterRetry = within(screen.getByText('Dee Okafor').closest('tr')!).getAllByRole('cell')
    expect(deeCellsAfterRetry[1]).toHaveTextContent('45 / 50h')
    expect(deeCellsAfterRetry[1]).toHaveAttribute('data-tier', 'high')
    expect(screen.getByRole('button', { name: 'Over-allocated only (1)' })).toBeInTheDocument()
  })

  it('aborts stale requests on rapid week navigation and blocks invalid date ranges', async () => {
    const signals: AbortSignal[] = []
    const pendingResolvers: Array<(res: Response) => void> = []

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input)
      if (init?.signal) {
        signals.push(init.signal)
      }
      if (url.includes('from=2025-12-29')) {
        return Promise.resolve(jsonResponse(makeFixtureResponse()))
      }
      return new Promise<Response>((resolve) => {
        pendingResolvers.push(resolve)
      })
    })

    render(<App />)
    await screen.findByText('Ana Silva')

    fireEvent.click(screen.getByRole('button', { name: 'Next week →' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next week →' }))

    expect(signals[1].aborted).toBe(true)
    expect(signals[2].aborted).toBe(false)

    pendingResolvers[1](
      jsonResponse(
        makeFixtureResponse({
          range: { from: '2026-01-12', to: '2026-01-30' },
          people: [
            {
              id: 99,
              name: 'Latest Range Person',
              weekly_hours: 40,
              allocations: { '2026-01-12': 10 },
            },
          ],
        }),
      ),
    )

    await screen.findByText('Latest Range Person')

    pendingResolvers[0](
      jsonResponse(
        makeFixtureResponse({
          people: [{ id: 88, name: 'Stale Person', weekly_hours: 40, allocations: {} }],
        }),
      ),
    )
    await new Promise((r) => setTimeout(r, 10))
    expect(screen.queryByText('Stale Person')).not.toBeInTheDocument()

    const countBeforeInvalid = fetchMock.mock.calls.length
    fireEvent.change(screen.getByLabelText('From date'), { target: { value: '2026-02-10' } })
    expect(screen.getByRole('alert')).toHaveTextContent(/before end date/i)
    expect(fetchMock.mock.calls.length).toBe(countBeforeInvalid)
  })

  it('loads additional pages when page.has_more is true', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        jsonResponse(
          makeFixtureResponse({
            people: [
              { id: 1, name: 'Ana Silva', weekly_hours: 40, allocations: {} },
            ],
            page: { limit: 1, next_cursor: 1, has_more: true },
          }),
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          makeFixtureResponse({
            people: [
              { id: 2, name: 'Bo Chen', weekly_hours: 40, allocations: {} },
            ],
            page: { limit: 1, next_cursor: null, has_more: false },
          }),
        ),
      )

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Silva')

    fireEvent.click(screen.getByRole('button', { name: 'Load more people' }))
    await screen.findByText('Bo Chen')
    expect(screen.getByText('Ana Silva')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Load more people' })).not.toBeInTheDocument()
  })

  it('preserves newer committed PATCH weekly_hours when an older in-flight GET resolves later', async () => {
    let resolveStaleGet: ((res: Response) => void) | null = null

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = String(input)
      if (url.includes('from=2025-12-29')) {
        return Promise.resolve(jsonResponse(makeFixtureResponse()))
      }
      if (url.includes('from=2026-01-05')) {
        return new Promise<Response>((resolve) => {
          resolveStaleGet = resolve
        })
      }
      if (url === '/api/people/1' && init?.method === 'PATCH') {
        return Promise.resolve(jsonResponse({ id: 1, name: 'Ana Silva', weekly_hours: 32 }))
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`))
    })

    const { rerender } = render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Silva')

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i }))
    fireEvent.change(screen.getByLabelText('Weekly hours for Ana Silva'), { target: { value: '32' } })

    rerender(<CapacityGrid from="2026-01-05" to="2026-01-23" />)
    expect(resolveStaleGet).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByLabelText('Weekly hours for Ana Silva')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /Edit weekly hours for Ana Silva, currently 32h\/wk/i }),
    ).toBeInTheDocument()

    resolveStaleGet!(
      jsonResponse(
        makeFixtureResponse({
          range: { from: '2026-01-05', to: '2026-01-23' },
          weeks: [
            FIXTURE_WEEKS[1],
            FIXTURE_WEEKS[2],
            {
              week_start: '2026-01-19',
              iso_week: '2026-W04',
              effective_from: '2026-01-19',
              effective_to: '2026-01-23',
              workdays: 5,
              capacity_ratio: 1,
            },
          ],
          people: [
            {
              id: 1,
              name: 'Ana Silva',
              weekly_hours: 40,
              allocations: { '2026-01-05': 24 },
            },
          ],
        }),
      ),
    )

    await screen.findByText('2026-W04')

    const anaRow = screen.getByText('Ana Silva').closest('tr')!
    expect(within(anaRow).getByText('32h/wk')).toBeInTheDocument()
    expect(within(anaRow).getAllByRole('cell')[0]).toHaveTextContent('24 / 32h')
  })

  it('restores focus to the capacity trigger on Escape, Cancel, and Save without focusing on mount', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/capacity')) {
        return jsonResponse(makeFixtureResponse())
      }
      if (url === '/api/people/1' && init?.method === 'PATCH') {
        return jsonResponse({ id: 1, name: 'Ana Silva', weekly_hours: 36 })
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Silva')

    const initialTrigger = screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i })
    expect(initialTrigger).not.toHaveFocus()

    fireEvent.click(initialTrigger)
    const escInput = screen.getByLabelText('Weekly hours for Ana Silva')
    expect(escInput).toHaveFocus()
    fireEvent.keyDown(escInput, { key: 'Escape' })
    expect(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i })).toHaveFocus()

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i }))
    fireEvent.change(screen.getByLabelText('Weekly hours for Ana Silva'), { target: { value: '36' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(screen.queryByLabelText('Weekly hours for Ana Silva')).not.toBeInTheDocument()
    })
    expect(
      screen.getByRole('button', { name: /Edit weekly hours for Ana Silva, currently 36h\/wk/i }),
    ).toHaveFocus()
  })

  it('keeps Save label on client validation errors, clears them on change, and shows Retry only after failed PATCH', async () => {
    let patchCalls = 0
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/capacity')) {
        return jsonResponse(makeFixtureResponse())
      }
      if (url === '/api/people/1' && init?.method === 'PATCH') {
        patchCalls += 1
        return jsonResponse({ error: 'service unavailable' }, 503)
      }
      throw new Error(`Unexpected request: ${url}`)
    })

    render(<CapacityGrid from="2025-12-29" to="2026-01-16" />)
    await screen.findByText('Ana Silva')

    fireEvent.click(screen.getByRole('button', { name: /Edit weekly hours for Ana Silva/i }))
    const input = screen.getByLabelText('Weekly hours for Ana Silva')

    fireEvent.change(input, { target: { value: '-5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/between 0 and 168/i)
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(patchCalls).toBe(0)

    fireEvent.change(input, { target: { value: '' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toHaveTextContent(/between 0 and 168/i)
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(patchCalls).toBe(0)

    fireEvent.change(input, { target: { value: '35' } })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert')).toHaveTextContent('service unavailable')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(patchCalls).toBe(1)
  })
})
