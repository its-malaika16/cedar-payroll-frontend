import { taxMonthFromDate, taxWeekFromDate, taxYearEndDate, taxYearStartDate, taxYearStartFromDate } from '../../../lib/hmrcTaxCalendar'

export type PayFrequency =
  | 'WEEKLY'
  | 'FORTNIGHTLY'
  | 'FOUR_WEEKLY'
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'YEARLY'

export const FREQUENCY_META: Record<
  PayFrequency,
  { title: string; unit: string; adjective: string }
> = {
  WEEKLY: { title: 'Weekly', unit: 'week', adjective: 'weekly' },
  FORTNIGHTLY: { title: 'Fortnightly', unit: 'fortnight', adjective: 'fortnightly' },
  FOUR_WEEKLY: { title: '4-Weekly', unit: '4-week', adjective: '4-weekly' },
  MONTHLY: { title: 'Monthly', unit: 'month', adjective: 'monthly' },
  QUARTERLY: { title: 'Quarterly', unit: 'quarter', adjective: 'quarterly' },
  YEARLY: { title: 'Yearly', unit: 'year', adjective: 'yearly' },
}

export function periodPayLabel(frequency?: string | null) {
  const key = String(frequency ?? '').toUpperCase()
  const meta = FREQUENCY_META[key as PayFrequency] ?? FREQUENCY_META.WEEKLY
  return `${meta.title} Pay`
}

export const WEEKDAYS = [
  { id: 1, name: 'Monday' },
  { id: 2, name: 'Tuesday' },
  { id: 3, name: 'Wednesday' },
  { id: 4, name: 'Thursday' },
  { id: 5, name: 'Friday' },
  { id: 6, name: 'Saturday' },
  { id: 0, name: 'Sunday' },
] as const

export type PayDateRuleKey =
  | 'period_end'
  | 'days_before'
  | 'days_after'
  | 'weekday_on_or_before'
  | 'weekday_on_or_after'
  | 'weekdays_before'
  | 'weekdays_after'
  | `${string}_on_or_before`
  | `${string}_on_or_after`
  | `${string}s_before`
  | `${string}s_after`

export type PayDateRule = {
  key: string
  count: number
  weekday: number
}

export function addDays(date: Date, days: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  next.setDate(next.getDate() + days)
  return next
}

export function dateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function parseDateKey(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, (month || 1) - 1, day || 1)
}

export function formatPreviewDate(date: Date): string {
  const weekday = date.toLocaleDateString('en-GB', { weekday: 'short' })
  const rest = date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
  return `${weekday}, ${rest}`
}

export function taxYearLabel(taxYear: number): string {
  return `${taxYear}/${String(taxYear + 1).slice(-2)}`
}

function onOrBeforeWeekday(date: Date, weekday: number): Date {
  const delta = (date.getDay() - weekday + 7) % 7
  return addDays(date, -delta)
}

function onOrAfterWeekday(date: Date, weekday: number): Date {
  const delta = (weekday - date.getDay() + 7) % 7
  return addDays(date, delta)
}

function nthWeekdayBefore(date: Date, weekday: number, count: number): Date {
  let cursor = onOrBeforeWeekday(addDays(date, -1), weekday)
  for (let index = 1; index < count; index += 1) cursor = addDays(cursor, -7)
  return cursor
}

function nthWeekdayAfter(date: Date, weekday: number, count: number): Date {
  let cursor = onOrAfterWeekday(addDays(date, 1), weekday)
  for (let index = 1; index < count; index += 1) cursor = addDays(cursor, 7)
  return cursor
}

function lastDateOfMonth(year: number, month: number): Date {
  return new Date(year, month + 1, 0)
}

function dayOfMonthDate(
  periodEnd: Date,
  monthOffset: 0 | 1,
  spec: number | 'last' | 'penultimate' | 'antepenultimate',
): Date {
  const year = periodEnd.getFullYear()
  const month = periodEnd.getMonth() + monthOffset
  const last = lastDateOfMonth(year, month)
  const lastDay = last.getDate()
  const day =
    spec === 'last'
      ? lastDay
      : spec === 'penultimate'
        ? Math.max(1, lastDay - 1)
        : spec === 'antepenultimate'
          ? Math.max(1, lastDay - 2)
          : Math.min(spec, lastDay)
  return new Date(last.getFullYear(), last.getMonth(), day)
}

function ordinalDay(day: number) {
  const teens = day % 100
  if (teens >= 11 && teens <= 13) return `${day}th`
  const ones = day % 10
  if (ones === 1) return `${day}st`
  if (ones === 2) return `${day}nd`
  if (ones === 3) return `${day}rd`
  return `${day}th`
}

const MONTH_DAY_SPECS: Array<{ key: string; spec: number | 'last' | 'penultimate' | 'antepenultimate'; label: string }> =
  [
    ...Array.from({ length: 28 }, (_, index) => {
      const day = index + 1
      return { key: String(day), spec: day, label: `${ordinalDay(day)} day` }
    }),
    { key: 'antepenultimate', spec: 'antepenultimate' as const, label: 'Antepenultimate day' },
    { key: 'penultimate', spec: 'penultimate' as const, label: 'Penultimate day' },
    { key: 'last', spec: 'last' as const, label: 'Last day' },
  ]

function parseMonthDayRule(key: string): {
  offset: 0 | 1
  spec: number | 'last' | 'penultimate' | 'antepenultimate'
} | null {
  const match = key.match(/^(next_)?dom_(last|penultimate|antepenultimate|\d+)$/)
  if (!match) return null
  const specRaw = match[2]
  const spec =
    specRaw === 'last' || specRaw === 'penultimate' || specRaw === 'antepenultimate'
      ? specRaw
      : Number(specRaw)
  if (typeof spec === 'number' && (!Number.isInteger(spec) || spec < 1 || spec > 28)) return null
  return { offset: match[1] ? 1 : 0, spec }
}

export function weekdayFromKey(key: string): number | null {
  const match = key.match(/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i)
  if (!match) return null
  const found = WEEKDAYS.find((day) => day.name.toLowerCase() === match[1].toLowerCase())
  return found ? found.id : null
}

export function applyPayDateRule(periodEnd: Date, rule: PayDateRule): Date {
  const namedWeekday = weekdayFromKey(rule.key)
  const weekday = namedWeekday ?? rule.weekday
  const count = Math.max(1, rule.count || 1)
  const monthDay = parseMonthDayRule(rule.key)

  if (monthDay) return dayOfMonthDate(periodEnd, monthDay.offset, monthDay.spec)
  if (rule.key === 'period_end') return periodEnd
  if (rule.key === 'days_before') return addDays(periodEnd, -count)
  if (rule.key === 'days_after') return addDays(periodEnd, count)
  if (rule.key === 'weekday_on_or_before' || rule.key.endsWith('_on_or_before')) {
    return onOrBeforeWeekday(periodEnd, weekday)
  }
  if (rule.key === 'weekday_on_or_after' || rule.key.endsWith('_on_or_after')) {
    return onOrAfterWeekday(periodEnd, weekday)
  }
  if (rule.key === 'weekdays_before' || /s_before$/.test(rule.key)) {
    return nthWeekdayBefore(periodEnd, weekday, count)
  }
  if (rule.key === 'weekdays_after' || /s_after$/.test(rule.key)) {
    return nthWeekdayAfter(periodEnd, weekday, count)
  }
  return periodEnd
}

function sameDay(left: Date, right: Date) {
  return dateKey(left) === dateKey(right)
}

function monthDayPayRule(payDate: Date, payMonth: number, weekday: number): PayDateRule | null {
  if (payMonth !== 0 && payMonth !== 1) return null
  const last = lastDateOfMonth(payDate.getFullYear(), payDate.getMonth()).getDate()
  const prefix = payMonth === 1 ? 'next_dom' : 'dom'
  const day = payDate.getDate()
  if (day === last) return { key: `${prefix}_last`, count: 1, weekday }
  if (day === last - 1) return { key: `${prefix}_penultimate`, count: 1, weekday }
  if (day === last - 2) return { key: `${prefix}_antepenultimate`, count: 1, weekday }
  if (day >= 1 && day <= 28) return { key: `${prefix}_${day}`, count: 1, weekday }
  return null
}

export function inferPayDateRule(periodEnd: Date, payDate: Date): PayDateRule {
  const weekday = payDate.getDay()
  const fallback = (): PayDateRule => {
    const startUtc = Date.UTC(periodEnd.getFullYear(), periodEnd.getMonth(), periodEnd.getDate())
    const payUtc = Date.UTC(payDate.getFullYear(), payDate.getMonth(), payDate.getDate())
    const offset = Math.round((payUtc - startUtc) / 86_400_000)
    if (offset === 0) return { key: 'period_end', count: 1, weekday }
    if (offset < 0) return { key: 'days_before', count: Math.abs(offset), weekday }
    return { key: 'days_after', count: offset, weekday }
  }

  if (sameDay(periodEnd, payDate)) return { key: 'period_end', count: 1, weekday }

  const payMonth =
    (payDate.getFullYear() - periodEnd.getFullYear()) * 12 + (payDate.getMonth() - periodEnd.getMonth())
  // The 5th of the following month can also be the Saturday after a Monday
  // month end. Keep that as the 5th. A same-month weekday, such as the Friday
  // after a Friday the 20th, is still resolved below.
  if (payMonth === 1) {
    const following = monthDayPayRule(payDate, 1, weekday)
    if (following) return following
  }

  for (const day of WEEKDAYS) {
    const slug = day.name.toLowerCase()
    if (sameDay(payDate, onOrBeforeWeekday(periodEnd, day.id))) {
      return { key: `${slug}_on_or_before`, count: 1, weekday: day.id }
    }
  }

  // "Friday after the period end" is the next Friday, including when the end
  // itself is a Friday. Check that before "on or after" and before a fixed
  // day of the month, or a Friday end is stored as the 27th and later months drift.
  for (const day of WEEKDAYS) {
    const slug = day.name.toLowerCase()
    if (sameDay(payDate, nthWeekdayAfter(periodEnd, day.id, 1))) {
      return { key: `${slug}s_after`, count: 1, weekday: day.id }
    }
    if (sameDay(payDate, nthWeekdayBefore(periodEnd, day.id, 1))) {
      return { key: `${slug}s_before`, count: 1, weekday: day.id }
    }
  }

  for (const day of WEEKDAYS) {
    const slug = day.name.toLowerCase()
    if (sameDay(payDate, onOrAfterWeekday(periodEnd, day.id))) {
      return { key: `${slug}_on_or_after`, count: 1, weekday: day.id }
    }
  }

  if (payMonth === 0) {
    const sameMonth = monthDayPayRule(payDate, 0, weekday)
    if (sameMonth) return sameMonth
  }

  return fallback()
}

export function payDateNeedsCount(key: string): boolean {
  return (
    key === 'days_before' ||
    key === 'days_after' ||
    key === 'weekdays_before' ||
    key === 'weekdays_after' ||
    /s_before$/.test(key) ||
    /s_after$/.test(key)
  )
}

export function payDateNeedsWeekday(key: string): boolean {
  return (
    key === 'weekday_on_or_before' ||
    key === 'weekday_on_or_after' ||
    key === 'weekdays_before' ||
    key === 'weekdays_after'
  )
}

export function payDateRuleGroups(unit: string, calendar = false) {
  const end = `the ${unit} end date`
  const groups: { label: string; options: { value: string; label: string }[] }[] = [
    {
      label: 'No offset',
      options: [{ value: 'period_end', label: `The ${unit} end date` }],
    },
    {
      label: 'Days before/after',
      options: [
        { value: 'days_before', label: `Day(s) before ${end}` },
        { value: 'days_after', label: `Day(s) after ${end}` },
      ],
    },
    {
      label: 'Weekday',
      options: [
        { value: 'weekday_on_or_before', label: `The week day on or before ${end}` },
        { value: 'weekday_on_or_after', label: `The week day on or after ${end}` },
        { value: 'weekdays_before', label: `Week day(s) before ${end}` },
        { value: 'weekdays_after', label: `Week day(s) after ${end}` },
      ],
    },
  ]

  for (const day of WEEKDAYS) {
    const slug = day.name.toLowerCase()
    groups.push({
      label: day.name,
      options: [
        { value: `${slug}_on_or_before`, label: `The ${day.name} on or before ${end}` },
        { value: `${slug}_on_or_after`, label: `The ${day.name} on or after ${end}` },
        { value: `${slug}s_before`, label: `${day.name}(s) before ${end}` },
        { value: `${slug}s_after`, label: `${day.name}(s) after ${end}` },
      ],
    })
  }

  if (calendar) {
    groups.push({
      label: 'Day of month',
      options: MONTH_DAY_SPECS.map((item) => ({
        value: `dom_${item.key}`,
        label: `${item.label} of month`,
      })),
    })
    groups.push({
      label: 'Day of following month',
      options: MONTH_DAY_SPECS.map((item) => ({
        value: `next_dom_${item.key}`,
        label: `${item.label} of following month`,
      })),
    })
  }

  return groups
}

export type SchedulePeriod = {
  number: number
  start: Date
  end: Date
  payDate: Date
  taxWeek: number | null
  taxMonth: number | null
}

export function isWeeklyFrequency(frequency: PayFrequency) {
  return frequency === 'WEEKLY' || frequency === 'FORTNIGHTLY' || frequency === 'FOUR_WEEKLY'
}

export function hmrcPeriodFromPayDate(payDate: Date, frequency: PayFrequency) {
  const weekly = isWeeklyFrequency(frequency)
  return {
    taxYear: taxYearStartFromDate(payDate),
    taxWeek: weekly ? taxWeekFromDate(payDate) : null,
    taxMonth: weekly ? null : taxMonthFromDate(payDate),
  }
}

function taxFortnightFromWeek(week: number) {
  return Math.min(27, Math.max(1, Math.ceil(week / 2)))
}

function taxFourWeekFromWeek(week: number) {
  return Math.min(14, Math.max(1, Math.ceil(week / 4)))
}

export function hmrcPeriodColumnLabel(frequency: PayFrequency | string | null | undefined) {
  const freq = asPayFrequency(frequency)
  if (freq === 'FORTNIGHTLY') return 'Tax fortnight'
  if (freq === 'FOUR_WEEKLY') return 'Tax 4-week'
  if (freq === 'QUARTERLY') return 'Tax quarter'
  if (freq === 'YEARLY') return 'Tax year'
  if (freq === 'WEEKLY') return 'Tax week'
  return 'Tax month'
}

export function hmrcPeriodLabel(
  frequency: PayFrequency | string | null | undefined,
  period: Pick<SchedulePeriod, 'number' | 'taxWeek' | 'taxMonth'> & { payDate?: Date },
) {
  const freq = asPayFrequency(frequency)
  const payDate = period.payDate && !Number.isNaN(period.payDate.getTime()) ? period.payDate : null
  const fromPay = payDate
    ? hmrcPeriodFromPayDate(payDate, freq)
    : { taxWeek: period.taxWeek, taxMonth: period.taxMonth }
  const week = fromPay.taxWeek ?? period.taxWeek
  const month = fromPay.taxMonth ?? period.taxMonth
  if (freq === 'WEEKLY') return `Week ${week ?? period.number}`
  if (freq === 'FORTNIGHTLY') {
    return `Fortnight ${week != null ? taxFortnightFromWeek(week) : period.number}`
  }
  if (freq === 'FOUR_WEEKLY') {
    return `4-Week ${week != null ? taxFourWeekFromWeek(week) : period.number}`
  }
  if (freq === 'QUARTERLY') {
    const quarter = month != null ? Math.min(4, Math.max(1, Math.ceil(month / 3))) : period.number
    return `Quarter ${quarter}`
  }
  if (freq === 'YEARLY') return 'Year'
  return `Month ${month ?? period.number}`
}

function calendarPeriodStart(end: Date, months: number): Date {
  const after = addDays(end, 1)
  return new Date(after.getFullYear(), after.getMonth() - months, after.getDate())
}

function daysOfMonth(year: number, month: number): Date[] {
  const last = lastDateOfMonth(year, month).getDate()
  return Array.from({ length: last }, (_, index) => new Date(year, month, index + 1))
}

function isWeekdayDate(date: Date) {
  const day = date.getDay()
  return day !== 0 && day !== 6
}

function weekdaysOfMonth(year: number, month: number) {
  return daysOfMonth(year, month).filter(isWeekdayDate)
}

function calendarDayFromEnd(year: number, month: number, fromEnd: number): Date {
  const last = lastDateOfMonth(year, month)
  const day = Math.max(1, last.getDate() - (Math.max(1, fromEnd) - 1))
  return new Date(last.getFullYear(), last.getMonth(), day)
}

function weekdayFromEnd(year: number, month: number, fromEnd: number): Date {
  const days = weekdaysOfMonth(year, month)
  if (days.length === 0) return lastDateOfMonth(year, month)
  const index = Math.max(0, days.length - Math.max(1, fromEnd))
  return days[index] ?? days[0]
}

function namedWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  occurrence: 1 | 2 | 3 | 4 | 'last',
): Date {
  const matches = daysOfMonth(year, month).filter((date) => date.getDay() === weekday)
  if (matches.length === 0) return lastDateOfMonth(year, month)
  if (occurrence === 'last') return matches[matches.length - 1]
  return matches[occurrence - 1] ?? matches[matches.length - 1]
}

export function applyPeriodEndRule(year: number, month: number, key: string): Date {
  const cursor = new Date(year, month, 1)
  const y = cursor.getFullYear()
  const m = cursor.getMonth()
  if (key === 'first_day') return new Date(y, m, 1)
  if (key === 'last_day') return lastDateOfMonth(y, m)
  if (key === 'penultimate_day') return calendarDayFromEnd(y, m, 2)
  if (key === 'antepenultimate_day') return calendarDayFromEnd(y, m, 3)
  const fromLastDay = /^from_last_day_(\d+)$/.exec(key)
  if (fromLastDay) return calendarDayFromEnd(y, m, Number(fromLastDay[1]))

  const weekdays = weekdaysOfMonth(y, m)
  if (key === 'first_weekday') return weekdays[0] ?? new Date(y, m, 1)
  if (key === 'last_weekday') return weekdays[weekdays.length - 1] ?? lastDateOfMonth(y, m)
  if (key === 'penultimate_weekday') return weekdayFromEnd(y, m, 2)
  if (key === 'antepenultimate_weekday') return weekdayFromEnd(y, m, 3)
  const fromLastWeekday = /^from_last_weekday_(\d+)$/.exec(key)
  if (fromLastWeekday) return weekdayFromEnd(y, m, Number(fromLastWeekday[1]))

  const named = /^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)_(1|2|3|4|last)$/.exec(key)
  if (named) {
    const weekday = weekdayFromKey(`${named[1]}_on_or_before`) ?? 1
    const occurrence = named[2] === 'last' ? 'last' : (Number(named[2]) as 1 | 2 | 3 | 4)
    return namedWeekdayOfMonth(y, m, weekday, occurrence)
  }

  const particular = /^dom_(\d+)$/.exec(key)
  if (particular) {
    const last = lastDateOfMonth(y, m)
    return new Date(last.getFullYear(), last.getMonth(), Math.min(Number(particular[1]), last.getDate()))
  }

  if (key === 'last') return lastDateOfMonth(y, m)
  const numeric = Number(key)
  if (Number.isInteger(numeric) && numeric >= 1) {
    const last = lastDateOfMonth(y, m)
    return new Date(last.getFullYear(), last.getMonth(), Math.min(numeric, last.getDate()))
  }
  return lastDateOfMonth(y, m)
}

export function inferPeriodEndRule(date: Date): string {
  const year = date.getFullYear()
  const month = date.getMonth()
  const day = date.getDate()
  const last = lastDateOfMonth(year, month).getDate()
  if (day === 1) return 'first_day'
  if (day === last) return 'last_day'

  // A saved schedule only stores the first end date. The 20th is often also
  // the third Friday (or similar), and treating it as that weekday makes every
  // later month end on a different day. Keep a numbered day as that day.
  // The last weekday is still recognised when the date is in the final week.
  const slug = WEEKDAYS.find((item) => item.id === date.getDay())?.name.toLowerCase()
  if (slug && last - day < 7) {
    const matches = daysOfMonth(year, month).filter((item) => item.getDay() === date.getDay())
    const index = matches.findIndex((item) => item.getDate() === day)
    if (index === matches.length - 1) return `${slug}_last`
  }

  if (day >= 1 && day <= 28) return `dom_${day}`

  if (isWeekdayDate(date)) {
    const weekdays = weekdaysOfMonth(year, month)
    const index = weekdays.findIndex((item) => item.getDate() === day)
    if (index === 0) return 'first_weekday'
    const fromEnd = weekdays.length - index
    if (fromEnd === 1) return 'last_weekday'
    if (fromEnd === 2) return 'penultimate_weekday'
    if (fromEnd === 3) return 'antepenultimate_weekday'
    if (fromEnd >= 4 && fromEnd <= 7) return `from_last_weekday_${fromEnd}`
  }

  const fromEnd = last - day + 1
  if (fromEnd === 2) return 'penultimate_day'
  if (fromEnd === 3) return 'antepenultimate_day'
  if (fromEnd >= 4 && fromEnd <= 7) return `from_last_day_${fromEnd}`
  if (day >= 1 && day <= 28) return `dom_${day}`
  return 'last_day'
}

export function periodEndRuleGroups() {
  const relativeDays = [
    { value: 'first_day', label: 'First day' },
    { value: 'last_day', label: 'Last day' },
    { value: 'penultimate_day', label: 'Penultimate day' },
    { value: 'antepenultimate_day', label: 'Antepenultimate day' },
    { value: 'from_last_day_4', label: 'Fourth from last day' },
    { value: 'from_last_day_5', label: 'Fifth from last day' },
    { value: 'from_last_day_6', label: 'Sixth from last day' },
    { value: 'from_last_day_7', label: 'Seventh from last day' },
  ]
  const relativeWeekdays = [
    { value: 'first_weekday', label: 'First weekday' },
    { value: 'last_weekday', label: 'Last weekday' },
    { value: 'penultimate_weekday', label: 'Penultimate weekday' },
    { value: 'antepenultimate_weekday', label: 'Antepenultimate weekday' },
    { value: 'from_last_weekday_4', label: 'Fourth from last weekday' },
    { value: 'from_last_weekday_5', label: 'Fifth from last weekday' },
    { value: 'from_last_weekday_6', label: 'Sixth from last weekday' },
    { value: 'from_last_weekday_7', label: 'Seventh from last weekday' },
  ]
  const particular = Array.from({ length: 28 }, (_, index) => {
    const day = index + 1
    return { value: `dom_${day}`, label: ordinalDay(day) }
  })
  const groups: { label: string; options: { value: string; label: string }[] }[] = [
    { label: 'Relative day', options: relativeDays },
    { label: 'Relative weekday', options: relativeWeekdays },
    { label: 'Particular day', options: particular },
  ]
  for (const day of WEEKDAYS) {
    const slug = day.name.toLowerCase()
    groups.push({
      label: day.name,
      options: [
        { value: `${slug}_1`, label: `First ${day.name}` },
        { value: `${slug}_2`, label: `Second ${day.name}` },
        { value: `${slug}_3`, label: `Third ${day.name}` },
        { value: `${slug}_4`, label: `Fourth ${day.name}` },
        { value: `${slug}_last`, label: `Last ${day.name}` },
      ],
    })
  }
  return groups
}

function nextCalendarEnd(previousEnd: Date, months: number, periodEndKey: string): Date {
  const cursor = new Date(previousEnd.getFullYear(), previousEnd.getMonth() + months, 1)
  return applyPeriodEndRule(cursor.getFullYear(), cursor.getMonth(), periodEndKey)
}

function periodEndKeyFromMonthDay(monthDay?: number | 'last' | string) {
  if (monthDay == null || monthDay === 'last') return 'last_day'
  if (typeof monthDay === 'string' && Number.isNaN(Number(monthDay))) return monthDay
  const day = typeof monthDay === 'number' ? monthDay : Number(monthDay)
  if (day >= 1 && day <= 28) return `dom_${day}`
  return 'last_day'
}

export function defaultFirstPeriodEnd(frequency: PayFrequency, from = new Date()): Date {
  const taxYear = taxYearStartFromDate(from)
  const yearStart = taxYearStartDate(taxYear)
  if (frequency === 'WEEKLY') return onOrAfterWeekday(yearStart, 5)
  if (frequency === 'FORTNIGHTLY') return addDays(onOrAfterWeekday(yearStart, 5), 7)
  if (frequency === 'FOUR_WEEKLY') return addDays(onOrAfterWeekday(yearStart, 5), 21)
  if (frequency === 'MONTHLY') return new Date(taxYear, 3, 30)
  if (frequency === 'QUARTERLY') return new Date(taxYear, 5, 30)
  return new Date(taxYear + 1, 2, 31)
}

export function periodLengthDays(frequency: PayFrequency): number {
  if (frequency === 'WEEKLY') return 7
  if (frequency === 'FORTNIGHTLY') return 14
  return 28
}

export function isCalendarFrequency(frequency: PayFrequency): boolean {
  return frequency === 'MONTHLY' || frequency === 'QUARTERLY' || frequency === 'YEARLY'
}

export function calendarEndFromParts(
  monthDay: number | 'last' | string,
  year: number,
  month: number,
): Date {
  return applyPeriodEndRule(year, month, periodEndKeyFromMonthDay(monthDay))
}

export function buildSchedulePreview(options: {
  frequency: PayFrequency
  firstEnd: Date
  rule: PayDateRule
  monthDay?: number | 'last' | string
  periodEndKey?: string
}): { taxYear: number; periods: SchedulePeriod[] } {
  const { frequency, firstEnd, rule } = options
  const periodEndKey = options.periodEndKey ?? periodEndKeyFromMonthDay(options.monthDay)
  const taxYear = taxYearStartFromDate(firstEnd)
  const yearEnd = taxYearEndDate(taxYear)
  const periods: SchedulePeriod[] = []

  if (isCalendarFrequency(frequency)) {
    const months = frequency === 'MONTHLY' ? 1 : frequency === 'QUARTERLY' ? 3 : 12
    let end = firstEnd
    let number = 1
    while (number <= 24) {
      if (number > 1 && end > yearEnd) break
      const payDate = applyPayDateRule(end, rule)
      const hmrc = hmrcPeriodFromPayDate(payDate, frequency)
      periods.push({
        number,
        start: calendarPeriodStart(end, months),
        end,
        payDate,
        taxWeek: hmrc.taxWeek,
        taxMonth: hmrc.taxMonth,
      })
      end = nextCalendarEnd(end, months, periodEndKey)
      number += 1
    }
    return { taxYear, periods }
  }

  const length = periodLengthDays(frequency)
  let end = firstEnd
  let number = 1
  while (number <= 60) {
    if (number > 1 && end > yearEnd) break
    const payDate = applyPayDateRule(end, rule)
    const hmrc = hmrcPeriodFromPayDate(payDate, frequency)
    periods.push({
      number,
      start: addDays(end, 1 - length),
      end,
      payDate,
      taxWeek: hmrc.taxWeek,
      taxMonth: hmrc.taxMonth,
    })
    end = addDays(end, length)
    number += 1
  }
  return { taxYear, periods }
}

export function asPayFrequency(value?: string | null): PayFrequency {
  const frequency = (value ?? '').toUpperCase()
  if (frequency === 'FORTNIGHTLY') return 'FORTNIGHTLY'
  if (frequency === 'FOUR_WEEKLY') return 'FOUR_WEEKLY'
  if (frequency === 'MONTHLY') return 'MONTHLY'
  if (frequency === 'QUARTERLY') return 'QUARTERLY'
  if (frequency === 'YEARLY') return 'YEARLY'
  return 'WEEKLY'
}

function mondayWeekStart(date: Date) {
  return addDays(date, -((date.getDay() + 6) % 7))
}

function cadenceBucketStart(date: Date, frequency: PayFrequency) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  if (frequency === 'MONTHLY') return new Date(day.getFullYear(), day.getMonth(), 1)
  if (frequency === 'QUARTERLY') return new Date(day.getFullYear(), Math.floor(day.getMonth() / 3) * 3, 1)
  if (frequency === 'YEARLY') return new Date(day.getFullYear(), 0, 1)
  const weekStart = mondayWeekStart(day)
  const length = periodLengthDays(frequency)
  if (length <= 7) return weekStart
  const epoch = mondayWeekStart(new Date(2020, 0, 6))
  const days = Math.round((weekStart.getTime() - epoch.getTime()) / 86_400_000)
  const offset = ((days % length) + length) % length
  return addDays(weekStart, -offset)
}

export function payrollCadenceLabel(frequency?: string | null) {
  const unit = FREQUENCY_META[asPayFrequency(frequency)].unit
  return `Payroll This ${unit.charAt(0).toUpperCase()}${unit.slice(1)}`
}

export function isDateInCurrentPayrollCadence(
  value?: string | null,
  frequency?: string | null,
  now = new Date(),
) {
  const key = String(value ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const freq = asPayFrequency(frequency)
  return cadenceBucketStart(parseDateKey(key), freq).getTime() === cadenceBucketStart(now, freq).getTime()
}

export function periodEndFromStart(start: Date, frequency: PayFrequency): Date {
  if (isCalendarFrequency(frequency)) {
    const months = frequency === 'MONTHLY' ? 1 : frequency === 'QUARTERLY' ? 3 : 12
    return addDays(new Date(start.getFullYear(), start.getMonth() + months, start.getDate()), -1)
  }
  return addDays(start, periodLengthDays(frequency) - 1)
}

export function periodsFromSavedSchedule(schedule: {
  pay_frequency?: string | null
  first_period_start_date?: string | null
  first_pay_date?: string | null
  period_end_rule?: string | null
  pay_date_rule?: string | null
  pay_date_count?: number | null
  pay_date_weekday?: number | null
}): { taxYear: number; periods: SchedulePeriod[] } {
  const frequency = asPayFrequency(schedule.pay_frequency)
  const firstStart = parseDateKey(String(schedule.first_period_start_date ?? '').slice(0, 10) || dateKey(new Date()))
  const firstEnd = periodEndFromStart(firstStart, frequency)
  const firstPay = schedule.first_pay_date
    ? parseDateKey(String(schedule.first_pay_date).slice(0, 10))
    : firstEnd
  const storedRule = schedule.pay_date_rule?.trim()
  const storedCount = Number(schedule.pay_date_count)
  const storedWeekday = Number(schedule.pay_date_weekday)
  const rule = storedRule
    ? {
        key: storedRule,
        count: Number.isFinite(storedCount) && storedCount > 0 ? storedCount : 1,
        weekday: Number.isFinite(storedWeekday) ? storedWeekday : 5,
      }
    : inferPayDateRule(firstEnd, firstPay)
  return buildSchedulePreview({
    frequency,
    firstEnd,
    rule,
    periodEndKey: schedule.period_end_rule?.trim() || inferPeriodEndRule(firstEnd),
  })
}

export function currentPeriodIndex(periods: SchedulePeriod[], on = new Date()): number {
  if (periods.length === 0) return 0
  const key = dateKey(on)
  const containing = periods.findIndex(
    (period) => dateKey(period.start) <= key && key <= dateKey(period.end),
  )
  if (containing >= 0) return containing
  const upcoming = periods.findIndex((period) => dateKey(period.start) > key)
  if (upcoming >= 0) return upcoming
  return periods.length - 1
}

export function firstPayDateInvalid(periods: SchedulePeriod[], taxYear: number): boolean {
  const first = periods[0]
  if (!first) return false
  return first.payDate < taxYearStartDate(taxYear)
}

export function monthDayOptions() {
  return periodEndRuleGroups().flatMap((group) => group.options)
}

export function monthYearOptions(from = new Date()) {
  const taxYear = taxYearStartFromDate(from)
  const options = []
  for (let offset = 0; offset < 24; offset += 1) {
    const date = new Date(taxYear, 3 + offset, 1)
    options.push({
      value: `${date.getFullYear()}-${date.getMonth()}`,
      label: date.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }),
      year: date.getFullYear(),
      month: date.getMonth(),
    })
  }
  return options
}
