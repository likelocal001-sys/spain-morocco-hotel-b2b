import type { Reservation } from './types'

/**
 * Special dates: public holidays and big events (football finals, trade fairs, festivals) that fill
 * hotels. Stored in `special_dates` (see supabase/migrations/20261214_special_dates.sql).
 */
export type SpecialKind = 'holiday' | 'festival' | 'sport' | 'fair' | 'concert' | 'other'
export type SpecialImpact = 'high' | 'medium'
export type SpecialSource = 'holiday' | 'recurring' | 'ai' | 'manual'
export type SpecialStatus = 'approved' | 'candidate' | 'rejected'

export interface SpecialDate {
  id: number
  sourceKey: string
  country: string
  /** ISO 3166-2 region (e.g. ES-AN) for a regional holiday; empty when the whole country or one city. */
  region: string | null
  /** One city; empty when it applies to the whole country or region. */
  city: string | null
  startDate: string
  endDate: string
  titleKo: string
  titleEs: string
  kind: SpecialKind
  impact: SpecialImpact
  source: SpecialSource
  sourceUrl: string | null
  status: SpecialStatus
}

export interface SpecialDateRow {
  id: number
  source_key: string
  country: string
  region: string | null
  city: string | null
  start_date: string
  end_date: string
  title_ko: string
  title_es: string
  kind: SpecialKind
  impact: SpecialImpact
  source: SpecialSource
  source_url: string | null
  status: SpecialStatus
}

export function fromRow(r: SpecialDateRow): SpecialDate {
  return {
    id: r.id,
    sourceKey: r.source_key,
    country: r.country,
    region: r.region,
    city: r.city,
    startDate: r.start_date,
    endDate: r.end_date,
    titleKo: r.title_ko,
    titleEs: r.title_es,
    kind: r.kind,
    impact: r.impact,
    source: r.source,
    sourceUrl: r.source_url,
    status: r.status,
  }
}

/** Country and region of the cities on agency itineraries, to match national and regional holidays. */
export const CITY_PLACE: Record<string, { country: string; region?: string }> = {
  Madrid: { country: 'ES', region: 'ES-MD' },
  Barcelona: { country: 'ES', region: 'ES-CT' },
  Lleida: { country: 'ES', region: 'ES-CT' },
  Sevilla: { country: 'ES', region: 'ES-AN' },
  Granada: { country: 'ES', region: 'ES-AN' },
  Malaga: { country: 'ES', region: 'ES-AN' },
  Cordoba: { country: 'ES', region: 'ES-AN' },
  Ronda: { country: 'ES', region: 'ES-AN' },
  Valencia: { country: 'ES', region: 'ES-VC' },
  Zaragoza: { country: 'ES', region: 'ES-AR' },
  Toledo: { country: 'ES', region: 'ES-CM' },
  Segovia: { country: 'ES', region: 'ES-CL' },
  Salamanca: { country: 'ES', region: 'ES-CL' },
  Bilbao: { country: 'ES', region: 'ES-PV' },
  'San Sebastian': { country: 'ES', region: 'ES-PV' },
  'Santiago de Compostela': { country: 'ES', region: 'ES-GA' },
  Andorra: { country: 'AD' },
  Lisboa: { country: 'PT' },
  Porto: { country: 'PT' },
  Faro: { country: 'PT' },
  Coimbra: { country: 'PT' },
  Fatima: { country: 'PT' },
  Nice: { country: 'FR' },
  Avignon: { country: 'FR' },
  Marseille: { country: 'FR' },
  Montpellier: { country: 'FR' },
  Nimes: { country: 'FR' },
  Arles: { country: 'FR' },
  Carcassonne: { country: 'FR' },
  Toulouse: { country: 'FR' },
  Lourdes: { country: 'FR' },
  Paris: { country: 'FR' },
  Tanger: { country: 'MA' },
  Casablanca: { country: 'MA' },
  Rabat: { country: 'MA' },
  Fes: { country: 'MA' },
  Marrakech: { country: 'MA' },
  Chefchaouen: { country: 'MA' },
  Meknes: { country: 'MA' },
  Ouarzazate: { country: 'MA' },
}

/** Cities whose events are looked up automatically, grouped so each lookup stays short. */
export const EVENT_CITY_GROUPS: string[][] = [
  ['Madrid', 'Toledo', 'Segovia', 'Salamanca'],
  ['Barcelona', 'Valencia', 'Zaragoza', 'Lleida'],
  ['Sevilla', 'Granada', 'Malaga', 'Cordoba', 'Ronda'],
  ['Bilbao', 'San Sebastian', 'Santiago de Compostela'],
  ['Lisboa', 'Porto', 'Fatima', 'Faro', 'Coimbra'],
]

/** Whether a special date concerns a stay in this city. */
export function appliesToCity(d: Pick<SpecialDate, 'country' | 'region' | 'city'>, city: string) {
  if (d.city) return d.city.toLowerCase() === city.toLowerCase()
  const place = CITY_PLACE[city]
  if (!place || place.country !== d.country) return false
  return !d.region || d.region === place.region
}

/** Nights run from check-in to the day before check-out; an event on any of them matters. */
export function overlapsStay(d: Pick<SpecialDate, 'startDate' | 'endDate'>, checkIn: string, checkOut: string) {
  return d.startDate < checkOut && d.endDate >= checkIn
}

export interface StayHit {
  stayId: string
  city: string
  date: SpecialDate
}

/** Approved special dates that fall on the nights of a booking, in date order, high impact first. */
export function specialDatesFor(r: Reservation, dates: SpecialDate[]): StayHit[] {
  if (r.status === 'cancelled') return []
  const stays = r.stays?.length ? r.stays : [{ id: r.id, city: r.city, checkIn: r.checkIn, checkOut: r.checkOut }]
  const hits: StayHit[] = []
  for (const s of stays) {
    for (const d of dates) {
      if (d.status !== 'approved') continue
      if (appliesToCity(d, s.city) && overlapsStay(d, s.checkIn, s.checkOut)) hits.push({ stayId: s.id, city: s.city, date: d })
    }
  }
  return hits.sort(
    (a, b) =>
      Number(b.date.impact === 'high') - Number(a.date.impact === 'high') || a.date.startDate.localeCompare(b.date.startDate),
  )
}

function iso(y: number, m: number, d: number) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function addDays(isoDate: string, days: number) {
  const [y, m, d] = isoDate.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return iso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate())
}

/** Easter Sunday (Gregorian, anonymous algorithm). */
export function easterSunday(year: number) {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return iso(year, month, day)
}

export type NewSpecialDate = Omit<SpecialDate, 'id' | 'status'> & { status?: SpecialStatus }

/** Festivals whose dates follow a fixed rule, added as approved every year. */
export function recurringDates(year: number): NewSpecialDate[] {
  const easter = easterSunday(year)
  return [
    {
      sourceKey: `recurring:semana-santa:${year}`,
      country: 'ES',
      region: null,
      city: null,
      startDate: addDays(easter, -7),
      endDate: easter,
      titleKo: '부활절 성주간 (Semana Santa)',
      titleEs: 'Semana Santa',
      kind: 'festival',
      impact: 'high',
      source: 'recurring',
      sourceUrl: null,
    },
    {
      sourceKey: `recurring:fallas:${year}`,
      country: 'ES',
      region: null,
      city: 'Valencia',
      startDate: iso(year, 3, 15),
      endDate: iso(year, 3, 19),
      titleKo: '발렌시아 불꽃축제 (Fallas)',
      titleEs: 'Fallas de Valencia',
      kind: 'festival',
      impact: 'high',
      source: 'recurring',
      sourceUrl: null,
    },
  ]
}

/** A public holiday as date.nager.at returns it. */
export interface NagerHoliday {
  date: string
  localName: string
  name: string
  countryCode: string
  global: boolean
  counties: string[] | null
}

/** One row per holiday and region (a national holiday has no region). */
export function holidayRows(list: NagerHoliday[]): NewSpecialDate[] {
  const out: NewSpecialDate[] = []
  for (const h of list) {
    const regions = h.global || !h.counties?.length ? [null] : h.counties
    for (const region of regions) {
      out.push({
        sourceKey: `holiday:${h.countryCode}:${h.date}:${region ?? 'all'}`,
        country: h.countryCode,
        region,
        city: null,
        startDate: h.date,
        endDate: h.date,
        titleKo: `공휴일 · ${h.localName}`,
        titleEs: `Festivo · ${h.localName}`,
        kind: 'holiday',
        impact: 'medium',
        source: 'holiday',
        sourceUrl: null,
      })
    }
  }
  return out
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Events from the model's answer: the first JSON array in the text, kept only when the city is one we
 * asked about and the dates are real, in the window and at most a month long.
 */
export function parseEventCandidates(text: string, cities: string[], from: string, to: string): NewSpecialDate[] {
  const match = text.match(/\[[\s\S]*\]/)
  if (!match) return []
  let raw: unknown
  try {
    raw = JSON.parse(match[0])
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const out: NewSpecialDate[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const e = item as Record<string, unknown>
    const city = cities.find((c) => c.toLowerCase() === String(e.city ?? '').trim().toLowerCase())
    const start = String(e.start ?? '')
    const end = String(e.end ?? e.start ?? '')
    const titleEs = String(e.title_es ?? '').trim().slice(0, 160)
    const titleKo = String(e.title_ko ?? '').trim().slice(0, 160) || titleEs
    if (!city || !titleEs || !ISO_DATE.test(start) || !ISO_DATE.test(end)) continue
    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) continue
    if (end < start || start > to || end < from || Date.parse(end) - Date.parse(start) > 31 * 86_400_000) continue
    const kind = (['festival', 'sport', 'fair', 'concert', 'other'] as const).find((k) => k === e.kind) ?? 'other'
    const url = typeof e.url === 'string' && /^https?:\/\//.test(e.url) ? e.url.slice(0, 500) : null
    out.push({
      sourceKey: `ai:${city}:${start}:${end}:${titleEs.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}`,
      country: CITY_PLACE[city]?.country ?? 'ES',
      region: null,
      city,
      startDate: start,
      endDate: end,
      titleKo,
      titleEs,
      kind,
      impact: e.impact === 'high' ? 'high' : 'medium',
      source: 'ai',
      sourceUrl: url,
    })
  }
  return out
}

export function toRow(d: NewSpecialDate) {
  return {
    source_key: d.sourceKey,
    country: d.country,
    region: d.region,
    city: d.city,
    start_date: d.startDate,
    end_date: d.endDate,
    title_ko: d.titleKo,
    title_es: d.titleEs,
    kind: d.kind,
    impact: d.impact,
    source: d.source,
    source_url: d.sourceUrl,
    status: d.status ?? (d.source === 'ai' ? 'candidate' : 'approved'),
  }
}

/** Look again once a month. */
export const COLLECT_EVERY_DAYS = 30
