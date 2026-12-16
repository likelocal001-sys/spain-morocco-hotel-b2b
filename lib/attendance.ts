export interface AttendanceSettings {
  workStart: string
  workEnd: string
  graceMinutes: number
  timezone: string
  workdays: number[]
  /** Office internet addresses (IP or range) clocking is allowed from; empty: anywhere. */
  allowedNetworks: string[]
  /** Only from a PC registered for the person (the first office PC each one uses is registered at once). */
  requireDevice: boolean
}

export interface AttendanceRecord {
  id: number
  userId: string
  workDate: string
  checkIn: string | null
  checkOut: string | null
  kind: 'work' | 'leave'
  note: string | null
  editedByEmail: string | null
  editedAt: string | null
}

export type DayStatus = 'normal' | 'late' | 'early' | 'absent' | 'leave' | 'off' | 'upcoming' | 'missingOut' | 'working'

export interface DayResult {
  date: string
  weekday: number
  isWorkday: boolean
  record?: AttendanceRecord
  statuses: DayStatus[]
  minutes: number
}

export interface MonthSummary {
  workdays: number
  present: number
  late: number
  early: number
  absent: number
  leave: number
  missingOut: number
  minutes: number
}

export const DEFAULT_SETTINGS: AttendanceSettings = {
  workStart: '09:00',
  workEnd: '18:00',
  graceMinutes: 0,
  timezone: 'Africa/Casablanca',
  workdays: [1, 2, 3, 4, 5],
  allowedNetworks: [],
  requireDevice: false,
}

export const TIMEZONES = ['Africa/Casablanca', 'Europe/Madrid', 'Asia/Seoul']

function zonedParts(ts: number, tz: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ts))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') % 24, mi: get('minute'), s: get('second') }
}

function offsetMinutes(ts: number, tz: string) {
  const p = zonedParts(ts, tz)
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - ts) / 60000)
}

export function zonedToUtc(date: string, time: string, tz: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, h, mi)
  let ts = guess - offsetMinutes(guess, tz) * 60000
  const corrected = guess - offsetMinutes(ts, tz) * 60000
  if (corrected !== ts) ts = corrected
  return new Date(ts).toISOString()
}

export function todayIn(tz: string, now = Date.now()) {
  const p = zonedParts(now, tz)
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
}

export function timeIn(iso: string | null, tz: string) {
  if (!iso) return ''
  const p = zonedParts(new Date(iso).getTime(), tz)
  return `${String(p.h).padStart(2, '0')}:${String(p.mi).padStart(2, '0')}`
}

export function formatDuration(minutes: number) {
  if (minutes <= 0) return '—'
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

export function daysOfMonth(month: string) {
  const [y, m] = month.split('-').map(Number)
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

export function evaluateMonth(
  month: string,
  records: AttendanceRecord[],
  settings: AttendanceSettings,
  today: string,
): DayResult[] {
  const byDate = new Map(records.map((r) => [r.workDate, r]))
  return daysOfMonth(month).map((date) => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    const isWorkday = settings.workdays.includes(weekday)
    const record = byDate.get(date)
    const statuses: DayStatus[] = []
    let minutes = 0

    if (record?.kind === 'leave') {
      statuses.push('leave')
    } else if (!record?.checkIn) {
      if (date >= today) statuses.push('upcoming')
      else statuses.push(isWorkday ? 'absent' : 'off')
    } else {
      const checkIn = new Date(record.checkIn).getTime()
      if (isWorkday) {
        const lateAfter =
          new Date(zonedToUtc(date, settings.workStart, settings.timezone)).getTime() + settings.graceMinutes * 60000
        if (checkIn > lateAfter) statuses.push('late')
      }
      if (record.checkOut) {
        const checkOut = new Date(record.checkOut).getTime()
        minutes = Math.max(0, Math.round((checkOut - checkIn) / 60000))
        if (isWorkday && checkOut < new Date(zonedToUtc(date, settings.workEnd, settings.timezone)).getTime()) {
          statuses.push('early')
        }
      } else {
        statuses.push(date === today ? 'working' : 'missingOut')
      }
      if (statuses.length === 0) statuses.push('normal')
    }
    return { date, weekday, isWorkday, record, statuses, minutes }
  })
}

export function summarize(days: DayResult[]): MonthSummary {
  const s: MonthSummary = { workdays: 0, present: 0, late: 0, early: 0, absent: 0, leave: 0, missingOut: 0, minutes: 0 }
  for (const day of days) {
    if (day.isWorkday) s.workdays++
    if (day.record?.checkIn && day.record.kind === 'work') s.present++
    if (day.statuses.includes('late')) s.late++
    if (day.statuses.includes('early')) s.early++
    if (day.statuses.includes('absent')) s.absent++
    if (day.statuses.includes('leave')) s.leave++
    if (day.statuses.includes('missingOut')) s.missingOut++
    s.minutes += day.minutes
  }
  return s
}

/** "HH:MM" now in `tz`. */
export function clockIn(tz: string, now = Date.now()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now)
}

/**
 * Which reminder a staff member should see now: clock in (a workday with no check-in yet), clock out
 * (past the end of the day, checked in but not out), or none.
 */
export function attendanceReminder(
  record: Pick<AttendanceRecord, 'checkIn' | 'checkOut' | 'kind'> | null | undefined,
  settings: AttendanceSettings,
  now = Date.now(),
): 'in' | 'out' | null {
  const today = todayIn(settings.timezone, now)
  if (!settings.workdays.includes(new Date(`${today}T00:00:00Z`).getUTCDay())) return null
  if (record?.kind === 'leave') return null
  if (!record?.checkIn) return 'in'
  if (!record.checkOut && clockIn(settings.timezone, now) >= settings.workEnd) return 'out'
  return null
}

/** Milliseconds until today's end of work in the office's time zone (undefined once it has passed). */
export function msUntilWorkEnd(settings: AttendanceSettings, now = Date.now()): number | undefined {
  const end = new Date(zonedToUtc(todayIn(settings.timezone, now), settings.workEnd, settings.timezone)).getTime()
  return end > now ? end - now : undefined
}

/** Office address lines typed by the manager: one per line (or comma), blanks dropped. */
export function parseNetworks(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean))]
}

/**
 * The range to allow for an address seen on a refused attempt: the office line's IPv4 block (/24, since the
 * provider moves the office between several addresses in it, e.g. .23, .75, .216) or its IPv6 /64. The
 * registered-PC check still applies inside the block.
 */
export function networkFor(ip: string): string {
  if (!ip.includes(':')) return `${ip.split('.').slice(0, 3).join('.')}.0/24`
  const [head = '', tail = ''] = ip.split('::')
  const h = head ? head.split(':') : []
  const t = ip.includes('::') && tail ? tail.split(':') : []
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h
  return `${groups.slice(0, 4).map((g) => g.toLowerCase()).join(':')}::/64`
}

/** "Windows PC · Chrome" style label from a browser's user agent. */
export function deviceLabel(ua: string | null | undefined): string {
  const s = ua ?? ''
  const os = /iPhone/.test(s)
    ? 'iPhone'
    : /iPad/.test(s)
      ? 'iPad'
      : /Android/.test(s)
        ? 'Android'
        : /Windows/.test(s)
          ? 'Windows PC'
          : /Mac OS X|Macintosh/.test(s)
            ? 'Mac'
            : /Linux/.test(s)
              ? 'Linux'
              : '?'
  const browser = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : ''
  return browser ? `${os} · ${browser}` : os
}

export const isMobileAgent = (ua: string | null | undefined) => /android|iphone|ipad|ipod|mobile/i.test(ua ?? '')
