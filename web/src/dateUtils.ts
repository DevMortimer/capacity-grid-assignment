export const DEFAULT_FROM = '2025-12-29'
export const DEFAULT_TO = '2026-01-16'
export const MAX_SPAN_DAYS = 731

export type SpanPreset = 3 | 6 | 12
export const SPAN_PRESETS: readonly SpanPreset[] = [3, 6, 12]

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86_400_000
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

export function parseISODateUTC(value: string): Date | null {
  const match = ISO_DATE_RE.exec(value)
  if (!match) return null

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return date
}

export function formatISODateUTC(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0')
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function addDays(isoDate: string, days: number): string {
  const date = parseISODateUTC(isoDate)
  if (!date) return isoDate
  return formatISODateUTC(new Date(date.getTime() + days * MS_PER_DAY))
}

export function shiftRange(
  from: string,
  to: string,
  days: number,
): { from: string; to: string } {
  return {
    from: addDays(from, days),
    to: addDays(to, days),
  }
}

export function applySpanPreset(from: string, weeks: SpanPreset): string {
  const date = parseISODateUTC(from)
  if (!date) return from
  const daysToAdd = date.getUTCDay() === 1 ? weeks * 7 - 3 : weeks * 7 - 1
  return formatISODateUTC(new Date(date.getTime() + daysToAdd * MS_PER_DAY))
}

export function activeSpanPreset(from: string, to: string): SpanPreset | null {
  for (const weeks of SPAN_PRESETS) {
    if (applySpanPreset(from, weeks) === to) {
      return weeks
    }
  }
  return null
}

export function inclusiveDays(from: string, to: string): number | null {
  const start = parseISODateUTC(from)
  const end = parseISODateUTC(to)
  if (!start || !end) return null
  return Math.round((end.getTime() - start.getTime()) / MS_PER_DAY) + 1
}

export function validateDateRange(from: string, to: string): string | null {
  const days = inclusiveDays(from, to)
  if (days === null) {
    return 'Enter valid start and end dates.'
  }
  if (days < 1) {
    return 'Start date must be on or before end date.'
  }
  if (days > MAX_SPAN_DAYS) {
    return `Date range cannot exceed ${MAX_SPAN_DAYS} days.`
  }
  return null
}

export function formatShortDate(isoDate: string): string {
  const date = parseISODateUTC(isoDate)
  if (!date) return isoDate
  return `${SHORT_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`
}

export function roundTo2(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

export function formatHours(value: number): string {
  return String(roundTo2(value))
}
