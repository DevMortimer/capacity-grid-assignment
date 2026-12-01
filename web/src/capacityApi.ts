export type DateRange = {
  from: string
  to: string
}

export type WeekBucket = {
  week_start: string
  iso_week: string
  effective_from: string | null
  effective_to: string | null
  workdays: number
  capacity_ratio: number
}

export type PersonCapacity = {
  id: number
  name: string
  weekly_hours: number
  allocations: Record<string, number>
}

export type PageMeta = {
  limit: number
  next_cursor: number | null
  has_more: boolean
}

export type CapacityResponse = {
  range: DateRange
  weeks: WeekBucket[]
  people: PersonCapacity[]
  page: PageMeta
}

export type PersonResponse = {
  id: number
  name: string
  weekly_hours: number
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError'
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown }
    if (typeof body?.error === 'string' && body.error.trim().length > 0) {
      return body.error.trim()
    }
  } catch {
  }
  return `${fallback} (HTTP ${res.status})`
}

export type FetchCapacityParams = {
  from: string
  to: string
  cursor?: number
  limit?: number
  signal?: AbortSignal
}

export async function fetchCapacity({
  from,
  to,
  cursor,
  limit,
  signal,
}: FetchCapacityParams): Promise<CapacityResponse> {
  const params = new URLSearchParams({ from, to })
  if (cursor !== undefined) {
    params.set('cursor', String(cursor))
  }
  if (limit !== undefined) {
    params.set('limit', String(limit))
  }

  const res = await fetch(`/api/capacity?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  })
  if (!res.ok) {
    throw new ApiError(await readErrorMessage(res, 'Failed to load capacity'), res.status)
  }
  return (await res.json()) as CapacityResponse
}

export async function updatePersonWeeklyHours(
  id: number,
  weeklyHours: number,
  signal?: AbortSignal,
): Promise<PersonResponse> {
  const res = await fetch(`/api/people/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ weekly_hours: weeklyHours }),
    signal,
  })
  if (!res.ok) {
    throw new ApiError(
      await readErrorMessage(res, 'Failed to save weekly hours'),
      res.status,
    )
  }
  return (await res.json()) as PersonResponse
}
