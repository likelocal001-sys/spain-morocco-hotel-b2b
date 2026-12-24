import type { OrderFlight, ScheduleDay, SpecialCondition } from './types'
import { CITY_INFO } from './i18n'

/**
 * Reads agency order sheets in the TON format ("ATTN / FROM / REF … HOTEL 날짜 | 지역 | 호텔"), and the
 * "NEW BOOKING SHEET" format ("REF … 7. HOTEL RQST: 08/09 JAN(1NT) FAT", see parseBookingSheet).
 * One worksheet = one group.
 */

export type GridValue = string | number | Date | null
/** Rows × columns, merged cells already filled with the master cell's value. */
export type Grid = GridValue[][]
/** Red text runs inside cells, keyed "row:col" (0-based grid indexes). */
export type GridMarks = Record<string, string[]>

export interface ParsedStay {
  city: string
  checkIn: string
  checkOut: string
  stars: number
  note?: string
}

export interface ParsedOrder {
  sheet: string
  groupName: string
  title: string
  stays: ParsedStay[]
  conditions: SpecialCondition[]
  /** The hotel instruction as written, e.g. "전일정 4성급 ( ALL 4* ) + PARADOR (1N)". */
  hotelText: string
  /** Each night exactly as written in the HOTEL table, for checking against the file. */
  nights: ExcelNight[]
  /** The HOTEL table region of the sheet, cell by cell, to show next to what was read. */
  area: ExcelArea
  /** Where each derived value came from: the text snippet and the cells containing it. */
  evidence: Evidence[]
  /** Problems the agency should look at before ordering. */
  warnings: OrderWarning[]
  /** SCHEDULE table, day by day (empty when the sheet has none). */
  schedule: ScheduleDay[]
  /** 항공 스케줄 lines. */
  flights: OrderFlight[]
  /** Head count written on the order ("1. PAX : 25PAX", "인원 : 25명"), when there is one. */
  pax?: number
}

export interface ExcelNight {
  date: string
  /** Region as written, e.g. "MAD". */
  region: string
  /** City it was read as. */
  city: string
}

export interface AreaCell {
  /** Excel address, e.g. "D31". */
  addr: string
  text: string
  rowSpan: number
  colSpan: number
}

export interface ExcelArea {
  /** Column letters across the top, e.g. ["A","B","C","D"]. */
  columns: string[]
  rows: { rowNumber: number; cells: AreaCell[] }[]
}

export interface Evidence {
  /** 'stars' or the id of a special condition. */
  target: string
  snippet: string
  cells: string[]
  /** Matching cells outside the HOTEL table (e.g. the summary HOTEL line), with their text. */
  outside: { addr: string; text: string }[]
}

export type OrderWarning = { code: 'unknownCity'; value: string } | { code: 'noRef' } | { code: 'gap'; value: string }

export class OrderParseError extends Error {
  constructor(
    public code: 'noHotelTable' | 'noNights',
    public sheet: string,
  ) {
    super(`${code} in sheet ${sheet}`)
  }
}

const CITY_CODES: Record<string, string> = {
  MAD: 'Madrid',
  BCN: 'Barcelona',
  VLC: 'Valencia',
  GRX: 'Granada',
  SVQ: 'Sevilla',
  SEV: 'Sevilla',
  LIS: 'Lisboa',
  OPO: 'Porto',
  AGP: 'Malaga',
  MLG: 'Malaga',
  TLD: 'Toledo',
  TOL: 'Toledo',
  ZAZ: 'Zaragoza',
  ZGZ: 'Zaragoza',
  FAT: 'Fatima',
  ILD: 'Lleida',
  LLE: 'Lleida',
  ODB: 'Cordoba',
  BIO: 'Bilbao',
  EAS: 'San Sebastian',
  SCQ: 'Santiago de Compostela',
  FAO: 'Faro',
  NCE: 'Nice',
  AVN: 'Avignon',
  MRS: 'Marseille',
  MPL: 'Montpellier',
  FNI: 'Nimes',
  CCF: 'Carcassonne',
  TLS: 'Toulouse',
  LDE: 'Lourdes',
  PAR: 'Paris',
  CDG: 'Paris',
  ORY: 'Paris',
  TNG: 'Tanger',
  CMN: 'Casablanca',
  CAS: 'Casablanca',
  RBA: 'Rabat',
  FEZ: 'Fes',
  RAK: 'Marrakech',
  OZZ: 'Ouarzazate',
}

const CITY_NAMES: Record<string, string> = {
  madrid: 'Madrid',
  마드리드: 'Madrid',
  barcelona: 'Barcelona',
  바르셀로나: 'Barcelona',
  valencia: 'Valencia',
  발렌시아: 'Valencia',
  granada: 'Granada',
  그라나다: 'Granada',
  sevilla: 'Sevilla',
  seville: 'Sevilla',
  세비야: 'Sevilla',
  lisboa: 'Lisboa',
  lisbon: 'Lisboa',
  리스본: 'Lisboa',
  porto: 'Porto',
  포르투: 'Porto',
  malaga: 'Malaga',
  málaga: 'Malaga',
  말라가: 'Malaga',
  toledo: 'Toledo',
  톨레도: 'Toledo',
  zaragoza: 'Zaragoza',
  사라고사: 'Zaragoza',
  fatima: 'Fatima',
  fátima: 'Fatima',
  파티마: 'Fatima',
  lleida: 'Lleida',
  lerida: 'Lleida',
  lérida: 'Lleida',
  레리다: 'Lleida',
  예이다: 'Lleida',
  cordoba: 'Cordoba',
  córdoba: 'Cordoba',
  코르도바: 'Cordoba',
  ronda: 'Ronda',
  론다: 'Ronda',
  segovia: 'Segovia',
  세고비아: 'Segovia',
  salamanca: 'Salamanca',
  살라망카: 'Salamanca',
  bilbao: 'Bilbao',
  빌바오: 'Bilbao',
  'san sebastian': 'San Sebastian',
  'san sebastián': 'San Sebastian',
  donostia: 'San Sebastian',
  산세바스티안: 'San Sebastian',
  'santiago de compostela': 'Santiago de Compostela',
  santiago: 'Santiago de Compostela',
  산티아고: 'Santiago de Compostela',
  andorra: 'Andorra',
  안도라: 'Andorra',
  faro: 'Faro',
  파루: 'Faro',
  coimbra: 'Coimbra',
  코임브라: 'Coimbra',
  nice: 'Nice',
  niza: 'Nice',
  니스: 'Nice',
  avignon: 'Avignon',
  aviñón: 'Avignon',
  avinon: 'Avignon',
  아비뇽: 'Avignon',
  marseille: 'Marseille',
  marsella: 'Marseille',
  마르세유: 'Marseille',
  montpellier: 'Montpellier',
  몽펠리에: 'Montpellier',
  nimes: 'Nimes',
  nîmes: 'Nimes',
  님: 'Nimes',
  arles: 'Arles',
  arlés: 'Arles',
  아를: 'Arles',
  carcassonne: 'Carcassonne',
  carcasona: 'Carcassonne',
  카르카손: 'Carcassonne',
  toulouse: 'Toulouse',
  tolosa: 'Toulouse',
  툴루즈: 'Toulouse',
  lourdes: 'Lourdes',
  루르드: 'Lourdes',
  paris: 'Paris',
  parís: 'Paris',
  파리: 'Paris',
  tanger: 'Tanger',
  tánger: 'Tanger',
  tangier: 'Tanger',
  tangiers: 'Tanger',
  탕헤르: 'Tanger',
  탕제: 'Tanger',
  casablanca: 'Casablanca',
  카사블랑카: 'Casablanca',
  rabat: 'Rabat',
  라바트: 'Rabat',
  fes: 'Fes',
  fez: 'Fes',
  fès: 'Fes',
  페스: 'Fes',
  페즈: 'Fes',
  marrakech: 'Marrakech',
  marrakesh: 'Marrakech',
  마라케시: 'Marrakech',
  chefchaouen: 'Chefchaouen',
  chaouen: 'Chefchaouen',
  셰프샤우엔: 'Chefchaouen',
  쉐프샤우엔: 'Chefchaouen',
  meknes: 'Meknes',
  mequinez: 'Meknes',
  메크네스: 'Meknes',
  ouarzazate: 'Ouarzazate',
  와르자자트: 'Ouarzazate',
}

/** Known city for a code or name, or undefined. */
/** Any spelling we display (Korean, local, English), accents ignored. */
function cityByAnyName(raw: string) {
  const fold = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
  const v = fold(raw)
  return (Object.keys(CITY_INFO) as (keyof typeof CITY_INFO)[]).find((k) => {
    const c = CITY_INFO[k]
    return [k, c.ko, c.local, c.en].some((n) => fold(n) === v)
  })
}

export function cityFromCode(raw: string): string | undefined {
  const v = raw.trim()
  return CITY_CODES[v.toUpperCase()] ?? CITY_NAMES[v.toLowerCase()] ?? cityByAnyName(v)
}

export function columnLetter(col: number) {
  let s = ''
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

function parseRange(range: string) {
  const m = range.match(/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/)
  if (!m) return undefined
  const col = (l: string) => [...l].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
  return {
    top: Number(m[2]),
    left: col(m[1]),
    bottom: Number(m[4] ?? m[2]),
    right: col(m[3] ?? m[1]),
  }
}

const displayText = (v: GridValue) =>
  v instanceof Date && !Number.isNaN(v.getTime()) ? `${v.getUTCMonth() + 1}월 ${String(v.getUTCDate()).padStart(2, '0')}일` : text(v)

const text = (v: GridValue) =>
  (v == null ? '' : v instanceof Date ? (Number.isNaN(v.getTime()) ? '' : v.toISOString()) : String(v)).trim()

function toISO(d: Date) {
  return d.toISOString().slice(0, 10)
}

function addDaysISO(iso: string, days: number) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return toISO(d)
}

/** Excel date cell → ISO day. Accepts Date, Excel serial numbers and "10월 01일" / "10/01" with a fallback year. */
function readDate(v: GridValue, year: number): string | undefined {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return toISO(v)
  if (typeof v === 'number' && v > 20000 && v < 80000) return toISO(new Date(Date.UTC(1899, 11, 30) + v * 86400000))
  const s = text(v)
  let m = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/) ?? s.match(/^(\d{1,2})[/.](\d{1,2})/)
  if (m) return `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
  return undefined
}

/** Value in the first non-empty cell to the right of a label cell matching `label`. */
function valueAfterLabel(grid: Grid, label: RegExp): { value: string; row: number; col: number } | undefined {
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r]
    for (let c = 0; c < row.length; c++) {
      if (!label.test(text(row[c]))) continue
      for (let k = c + 1; k < row.length; k++) {
        const v = text(row[k])
        if (v && !label.test(v)) return { value: v, row: r, col: k }
      }
    }
  }
  return undefined
}

/** Star grade and special conditions from the hotel instruction text. */
export function readHotelText(raw: string): {
  stars?: number
  starsSnippet?: string
  conditions: SpecialCondition[]
  snippets: Record<string, string>
} {
  const s = raw.toUpperCase()
  const conditions: SpecialCondition[] = []
  const snippets: Record<string, string> = {}
  const add = (kind: SpecialCondition['kind'], nights: number, snippet: string) => {
    const c: SpecialCondition = { id: Math.random().toString(36).slice(2, 10), kind, nights, cities: [] }
    conditions.push(c)
    // Snippet in the original casing, for highlighting.
    const at = s.indexOf(snippet)
    snippets[c.id] = at >= 0 ? raw.slice(at, at + snippet.length) : snippet
  }
  const parador = s.match(/PARADOR\S*\s*\(\s*(\d+)\s*N\s*\)?/)
  const paradorWord = s.match(/PARADOR|파라도르/)
  if (parador) add('parador', Number(parador[1]), parador[0])
  else if (paradorWord) add('parador', 1, paradorWord[0])
  const five =
    s.match(/5\s*(?:\*|성급?|STAR)[^()+]*\(\s*(\d+)\s*N\s*\)?/) ??
    // "특급호텔(5성급) 1박"
    s.match(/(?:특급\s*호텔\s*)?\(?\s*5\s*(?:\*|성급?)\s*\)?\s*(\d+)\s*(?:박|N\b)/)
  if (five) add('fiveStar', Number(five[1]), five[0])
  // The base grade is the one that is not tied to a night count, e.g. "ALL 4*" / "4성급".
  const all =
    s.match(/ALL\s*(\d)\s*\*/) ??
    s.match(/전일정\s*(\d)\s*성급?/) ??
    // "전 일정 1급(4성)"
    s.match(/전\s*일정\s*(?:\d\s*급\s*)?\(?\s*(\d)\s*성/) ??
    s.match(/(\d)\s*성급/)
  const stars = all ? Number(all[1]) : undefined
  const valid = stars && stars >= 2 && stars <= 5 ? stars : undefined
  const starsSnippet = valid && all ? raw.slice(s.indexOf(all[0]), s.indexOf(all[0]) + all[0].length) : undefined
  return { stars: valid, starsSnippet, conditions, snippets }
}

const TIME = /\d{1,2}:\d{2}/

/** SCHEDULE rows: "DAY n" | date | route | … | flight times. Merged cells repeat, so each text is taken once. */
export function readSchedule(grid: Grid, year: number, marks: GridMarks = {}): ScheduleDay[] {
  const days: ScheduleDay[] = []
  for (let r = 0; r < grid.length; r++) {
    const row = grid[r]
    const c = row.findIndex((v) => /^(?:DAY\s*\d+|\d+\s*일\s*차)$/i.test(text(v)))
    if (c < 0) continue
    const day = Number(text(row[c]).replace(/\D/g, ''))
    let date: string | undefined
    let route = ''
    let routeCol = -1
    let time: string | undefined
    for (let k = c + 1; k < row.length; k++) {
      const v = row[k]
      const t = text(v)
      if (!t) continue
      if (!route && !date) {
        const d = readDate(v, year)
        if (d) {
          date = d
          continue
        }
      }
      if (t === text(row[k - 1])) continue
      if (!route && !(v instanceof Date) && !(TIME.test(t) && t.length < 20)) {
        route = t.replace(/\s+/g, ' ')
        routeCol = k
      } else if (TIME.test(t) && t !== route) {
        time = t
        if (route) break
      }
    }
    if (!route && !date) continue
    const red = routeCol >= 0 ? (marks[`${r}:${routeCol}`] ?? []).map((m) => m.trim()).filter(Boolean) : []
    days.push({ day, ...(date ? { date } : {}), route, ...(time ? { time } : {}), ...(red.length ? { marks: red } : {}) })
  }
  return days
}

/** 항공 스케줄 rows: label | date | "ICN / BCN" | "TW 407" | "11:05 / 19:00". */
export function readFlights(grid: Grid, year: number): OrderFlight[] {
  const flights: OrderFlight[] = []
  for (const row of grid) {
    const c = row.findIndex((v) => /^(항공\s*스케[줄쥴]|항공|FLIGHTS?|AIR)$/i.test(text(v)))
    if (c < 0) continue
    let date: string | undefined
    let route = ''
    let flight: string | undefined
    let time: string | undefined
    let last = ''
    for (let k = c + 1; k < row.length; k++) {
      const v = row[k]
      const t = text(v)
      if (!t || t === last) continue
      last = t
      const d = !date && !route ? readDate(v, year) : undefined
      if (d) date = d
      else if (!route && /[A-Z]{3}\s*\/\s*[A-Z]{3}/i.test(t)) route = t.replace(/\s+/g, ' ')
      else if (!flight && /^[A-Z0-9]{2}\s*\d{2,4}$/i.test(t)) flight = t
      else if (!time && TIME.test(t)) time = t
    }
    if (route) flights.push({ ...(date ? { date } : {}), route, ...(flight ? { flight } : {}), ...(time ? { time } : {}) })
  }
  return flights
}

export function parseOrderGrid(grid: Grid, sheet: string, merges: string[] = [], marks: GridMarks = {}): ParsedOrder {
  const warnings: OrderWarning[] = []

  // Group name: "<FROM prefix>-<REF>", e.g. FROM "TON / …" + REF "100113" → "TON-100113".
  const from = valueAfterLabel(grid, /^FROM\s*:?$/i)?.value ?? ''
  const prefix = from.split(/[/,]/)[0].trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const ref = valueAfterLabel(grid, /^REF\.?\s*:?$/i)
  const refCode = ref?.value.replace(/\s+/g, '') ?? ''
  if (!refCode) warnings.push({ code: 'noRef' })
  let title = ''
  if (ref) {
    const row = grid[ref.row]
    for (let k = ref.col + 1; k < row.length; k++) {
      const v = text(row[k])
      if (v && v !== ref.value) {
        title = v.replace(/^-\s*/, '')
        break
      }
    }
  }
  const groupName = [prefix, refCode].filter(Boolean).join('-') || sheet

  // Year for dates written without one: first full date found anywhere on the sheet.
  let year = new Date().getUTCFullYear()
  outer: for (const row of grid) {
    for (const v of row) {
      if (v instanceof Date) {
        year = v.getUTCFullYear()
        break outer
      }
    }
  }

  // HOTEL table: header row with 날짜 | 지역 | 호텔.
  let header = -1
  let dateCol = -1
  let cityCol = -1
  let hotelCol = -1
  for (let r = 0; r < grid.length && header < 0; r++) {
    const cells = grid[r].map(text)
    const d = cells.findIndex((v) => /^(날짜|DATE)$/i.test(v))
    const c = cells.findIndex((v) => /^(지역|도시|CITY)$/i.test(v))
    const h = cells.findIndex((v, i) => i > d && /^(호텔|HOTEL)$/i.test(v))
    if (d >= 0 && c >= 0) {
      header = r
      dateCol = d
      cityCol = c
      hotelCol = h >= 0 ? h : c + 1
    }
  }
  if (header < 0) {
    const booking = parseBookingSheet(grid, sheet, merges)
    if (booking) return booking
    throw new OrderParseError('noHotelTable', sheet)
  }

  const nights: { date: string; city: string; hotel: string; row: number }[] = []
  let lastCity = ''
  for (let r = header + 1; r < grid.length; r++) {
    const row = grid[r]
    const date = readDate(row[dateCol] ?? null, year)
    if (!date) {
      if (nights.length) break
      continue
    }
    const city = text(row[cityCol] ?? null) || lastCity
    lastCity = city
    nights.push({ date, city, hotel: text(row[hotelCol] ?? null), row: r })
  }
  if (!nights.length) throw new OrderParseError('noNights', sheet)

  // The instruction that appears most often is the general rule; any other text is a per-night note.
  const counts = new Map<string, number>()
  for (const n of nights) counts.set(n.hotel, (counts.get(n.hotel) ?? 0) + 1)
  const hotelText = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  const { stars = 4, starsSnippet, conditions, snippets } = readHotelText(hotelText)

  const stays: ParsedStay[] = []
  const unknown = new Set<string>()
  for (const n of nights) {
    const city = cityFromCode(n.city) ?? n.city
    if (!cityFromCode(n.city) && n.city) unknown.add(n.city)
    const note = n.hotel && n.hotel !== hotelText ? n.hotel : undefined
    const last = stays[stays.length - 1]
    if (last && last.city === city && last.checkOut === n.date && !note && !last.note) {
      last.checkOut = addDaysISO(n.date, 1)
    } else {
      if (last && last.checkOut !== n.date) warnings.push({ code: 'gap', value: `${last.checkOut} → ${n.date}` })
      stays.push({ city, checkIn: n.date, checkOut: addDaysISO(n.date, 1), stars, ...(note ? { note } : {}) })
    }
  }
  unknown.forEach((value) => warnings.push({ code: 'unknownCity', value }))

  const excelNights = nights.map((n) => ({ date: n.date, region: n.city, city: cityFromCode(n.city) ?? n.city }))

  // HOTEL table region: header row to last night, from the leftmost filled column to the end of the hotel column's merge.
  const ranges = mergeRanges(merges)
  const top = header + 1
  const bottom = nights[nights.length - 1].row + 1
  const hotelMerge = ranges.find((m) => m.top <= top + 1 && m.bottom >= top + 1 && m.left <= hotelCol + 1 && m.right >= hotelCol + 1)
  let left = dateCol + 1
  for (let c = dateCol; c >= 1; c--) if (text(grid[header][c - 1])) left = c
  const right = Math.max(hotelCol + 1, hotelMerge?.right ?? 0)
  const area = areaOf(grid, ranges, top, bottom, left, right)
  const evidence = evidenceOf(grid, ranges, top, bottom, conditions, snippets, starsSnippet)

  const schedule = readSchedule(grid, year, marks)
  const flights = readFlights(grid, year)
  return { sheet, groupName, title, stays, conditions, hotelText, warnings, nights: excelNights, area, evidence, schedule, flights, ...withPax(grid) }
}

type MergeRange = NonNullable<ReturnType<typeof parseRange>>

function mergeRanges(merges: string[]) {
  return merges.map(parseRange).filter((r): r is MergeRange => Boolean(r))
}

/** The sheet region rows top..bottom, columns left..right (1-based), cell by cell with merges clipped to it. */
function areaOf(grid: Grid, ranges: MergeRange[], top: number, bottom: number, left: number, right: number): ExcelArea {
  const covered = new Set<string>()
  const rows: ExcelArea['rows'] = []
  for (let r = top; r <= bottom; r++) {
    const cells: AreaCell[] = []
    for (let c = left; c <= right; c++) {
      const key = `${r}:${c}`
      if (covered.has(key)) continue
      const m = ranges.find((x) => x.top <= r && x.bottom >= r && x.left <= c && x.right >= c)
      let rowSpan = 1
      let colSpan = 1
      if (m) {
        // Clip merges to the area; a merge that started above starts here.
        const mBottom = Math.min(m.bottom, bottom)
        const mRight = Math.min(m.right, right)
        rowSpan = mBottom - r + 1
        colSpan = mRight - c + 1
        for (let rr = r; rr <= mBottom; rr++) for (let cc = c; cc <= mRight; cc++) covered.add(`${rr}:${cc}`)
      }
      cells.push({ addr: `${columnLetter(c)}${r}`, text: displayText(grid[r - 1]?.[c - 1] ?? null), rowSpan, colSpan })
    }
    rows.push({ rowNumber: r, cells })
  }
  const columns = Array.from({ length: right - left + 1 }, (_, i) => columnLetter(left + i))
  return { columns, rows }
}

/** Cells anywhere on the sheet that contain each snippet (inside the hotel region and outside it). */
function evidenceOf(
  grid: Grid,
  ranges: MergeRange[],
  top: number,
  bottom: number,
  conditions: SpecialCondition[],
  snippets: Record<string, string>,
  starsSnippet?: string,
): Evidence[] {
  const inArea = (addr: string) => {
    const n = Number(addr.replace(/^[A-Z]+/, ''))
    return n >= top && n <= bottom
  }
  const textAt = (addr: string) => {
    const r = parseRange(addr)
    return r ? text(grid[r.top - 1]?.[r.left - 1] ?? null) : ''
  }
  const cellsWith = (snippet: string) => {
    const found: string[] = []
    const seen = new Set<string>()
    grid.forEach((row, r) =>
      row.forEach((v, c) => {
        if (!text(v).toUpperCase().includes(snippet.toUpperCase())) return
        const m = ranges.find((x) => x.top <= r + 1 && x.bottom >= r + 1 && x.left <= c + 1 && x.right >= c + 1)
        const addr = m ? `${columnLetter(m.left)}${m.top}` : `${columnLetter(c + 1)}${r + 1}`
        if (!seen.has(addr)) {
          seen.add(addr)
          found.push(addr)
        }
      }),
    )
    return found
  }
  const evidenceFor = (target: string, snippet: string): Evidence => {
    const cells = cellsWith(snippet)
    return { target, snippet, cells, outside: cells.filter((a) => !inArea(a)).map((addr) => ({ addr, text: textAt(addr) })) }
  }
  const evidence = conditions.map((c) => evidenceFor(c.id, snippets[c.id]))
  if (starsSnippet) evidence.push(evidenceFor('stars', starsSnippet))
  return evidence
}

/**
 * The head count on the order: a "PAX" or "인원" line ("1. PAX : 25PAX, 12TWN+1SGL", "인원: 25명"). Only a line
 * whose label is the head count is read, so "가이드 1명" or a flight number is not taken for it.
 */
export function readPax(grid: Grid): number | undefined {
  for (const row of grid) {
    const line = row.map(text).filter(Boolean).join(' ')
    if (!/^\s*(?:\d+\s*[.)]\s*)?(?:PAX|총?\s*인원)/i.test(line)) continue
    const n = line.match(/(\d{1,3})\s*(?:PAX|명|인)/i)?.[1] ?? line.match(/(?:PAX|인원)\s*[:：]?\s*(\d{1,3})\b/i)?.[1]
    if (n && Number(n) > 0) return Number(n)
  }
  return undefined
}

const withPax = (grid: Grid) => {
  const pax = readPax(grid)
  return pax ? { pax } : {}
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** Text of all non-empty cells of a row, merged repeats once. */
function rowTexts(row: GridValue[]) {
  const out: { col: number; value: GridValue; text: string }[] = []
  row.forEach((v, col) => {
    const t = text(v)
    if (t && t !== out[out.length - 1]?.text) out.push({ col, value: v, text: t })
  })
  return out
}

/**
 * "NEW BOOKING SHEET" orders (e.g. 노랑풍선 KCT): REF "KCT01087325노랑-…", "3. CNDN.", "6. REMARK",
 * "7. HOTEL RQST" with lines "08/09 | JAN(1NT) | FAT" (check-in/check-out day, month, nights, city code)
 * and "9. TOUR SKD" with lines "date | weekday | route | flight | meals".
 */
export function parseBookingSheet(grid: Grid, sheet: string, merges: string[] = []): ParsedOrder | undefined {
  const find = (re: RegExp) => {
    for (let r = 0; r < grid.length; r++) {
      const c = grid[r].findIndex((v) => re.test(text(v)))
      if (c >= 0) return { row: r, col: c }
    }
    return undefined
  }
  const rq = find(/HOTEL\s*R(?:E)?Q(?:UE)?ST/i)
  if (!rq) return undefined
  const warnings: OrderWarning[] = []

  // Group: the code at the start of REF ("KCT01087325"); the rest is the product name.
  const ref = valueAfterLabel(grid, /^REF\.?\s*:?$/i)?.value ?? ''
  const code = ref.match(/^[A-Z]{2,4}\s*-?\s*\d{4,}/i)?.[0].replace(/[\s-]+/g, '').toUpperCase() ?? ''
  if (!code) warnings.push({ code: 'noRef' })
  const groupName = code || ref.split(/\s/)[0] || sheet
  // The product page (일정URL) is the product link; otherwise the product name.
  const url = grid.flat().map(text).join(' ').match(/https?:\/\/\S+/)?.[0] ?? ''
  const title = url || ref.slice(code.length).replace(/^[-\s]+/, '')

  // Year for "08/09 JAN": the departure date (SEL DEP DATE, else the first full date on the sheet).
  let anchor: Date | undefined
  const dep = find(/DEP\.?\s*DATE/i)
  if (dep) anchor = rowTexts(grid[dep.row]).map((c) => c.value).find((v): v is Date => v instanceof Date)
  if (!anchor) anchor = grid.flat().find((v): v is Date => v instanceof Date && v.getUTCFullYear() > 2000)
  const anchorISO = anchor ? toISO(anchor) : `${new Date().getUTCFullYear()}-01-01`
  const dated = (month: number, day: number) => {
    const y = Number(anchorISO.slice(0, 4))
    const iso = (year: number) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
    // A night well before the departure is in the next year (orders written in December for January).
    return iso(y) < addDaysISO(anchorISO, -60) ? iso(y + 1) : iso(y)
  }

  // Hotel lines right under "HOTEL RQST", up to the next numbered section.
  const nights: { date: string; city: string; row: number; nights: number }[] = []
  let lastRow = rq.row
  for (let r = rq.row + 1; r < grid.length; r++) {
    const cells = rowTexts(grid[r])
    if (!cells.length) continue
    const line = cells.map((c) => c.text).join(' ')
    const m = line.match(/^(\d{1,2})\s*\/\s*(\d{1,2})\s+([A-Z]{3})(?:\s*[-/]\s*([A-Z]{3}))?\s*\(\s*(\d+)\s*N(?:IGH)?TS?\s*\)\s*([A-Z가-힣][\w가-힣 .'-]*)/i)
    if (!m) {
      if (nights.length || /^\d+\.\s/.test(line)) break
      continue
    }
    const month = MONTHS.indexOf(m[3].toUpperCase()) + 1
    if (!month) break
    const n = Number(m[5])
    const checkIn = dated(month, Number(m[1]))
    nights.push({ date: checkIn, city: m[6].trim().split(/\s+/)[0], row: r, nights: n })
    const outDay = Number(m[2])
    const checkOut = addDaysISO(checkIn, n)
    if (Number(checkOut.slice(8, 10)) !== outDay) warnings.push({ code: 'gap', value: `${cells[0].text} ${m[3]}(${n}NT)` })
    lastRow = r
  }
  if (!nights.length) throw new OrderParseError('noNights', sheet)

  // Hotel grade: the CNDN line and the remarks about hotels.
  const lines = grid.map((row) => rowTexts(row).map((c) => c.text).join(' '))
  const cndn = lines.find((l) => /CNDN|CONDITION/i.test(l))?.replace(/^.*?(?:CNDN|CONDITION)\.?\s*:?\s*/i, '').replace(/^:\s*/, '') ?? ''
  const hotelLines = lines.filter((l) => /\d\s*성|성급|\d\s*\*|\bSTAR|PARADOR|파라도르/i.test(l) && !/HOTEL\s*R(?:E)?Q/i.test(l))
  const hotelText = [cndn, ...hotelLines.map((l) => l.replace(/^\d+>\s*/, ''))].filter(Boolean).join(' · ')
  const { stars = 4, starsSnippet, conditions, snippets } = readHotelText(hotelText)

  const stays: ParsedStay[] = []
  const unknown = new Set<string>()
  const excelNights: ExcelNight[] = []
  for (const n of nights) {
    const city = cityFromCode(n.city) ?? n.city
    if (!cityFromCode(n.city)) unknown.add(n.city)
    const last = stays[stays.length - 1]
    if (last && last.checkOut !== n.date) warnings.push({ code: 'gap', value: `${last.checkOut} → ${n.date}` })
    const checkOut = addDaysISO(n.date, n.nights)
    if (last && last.city === city && last.checkOut === n.date) last.checkOut = checkOut
    else stays.push({ city, checkIn: n.date, checkOut, stars })
    for (let i = 0; i < n.nights; i++) excelNights.push({ date: addDaysISO(n.date, i), region: n.city, city })
  }
  unknown.forEach((value) => warnings.push({ code: 'unknownCity', value }))

  const ranges = mergeRanges(merges)
  const top = rq.row + 1
  const bottom = lastRow + 1
  let right = 1
  for (let r = top; r <= bottom; r++) grid[r - 1].forEach((v, c) => text(v) && (right = Math.max(right, c + 1)))
  const area = areaOf(grid, ranges, top, bottom, rq.col + 1, Math.max(right, rq.col + 1))
  const evidence = evidenceOf(grid, ranges, top, bottom, conditions, snippets, starsSnippet)

  // TOUR SKD: date | weekday | route | flight "KE921(ARR.1945)" | meals "[L:L/D:L]". Side notes further right are left out.
  const schedule: ScheduleDay[] = []
  const flights: OrderFlight[] = []
  const skd = find(/TOUR\s*SKD|SCHEDULE|ITINERARY/i)
  if (skd) {
    for (let r = skd.row + 1; r < grid.length; r++) {
      const cells = rowTexts(grid[r])
      const date = cells[0] ? readDate(cells[0].value, Number(anchorISO.slice(0, 4))) : undefined
      if (!date || cells[0].col > 1) {
        if (schedule.length) break
        continue
      }
      const rest = cells.slice(1).filter((c) => !/^(MON|TUE|WED|THU|FRI|SAT|SUN)[A-Z]*\.?$|^[월화수목금토일]$/i.test(c.text))
      const route = rest[0]?.text.replace(/\s+/g, ' ') ?? ''
      const flightCell = rest.slice(1).find((c) => /^[A-Z0-9]{2}\s*\d{0,4}\s*(?:\(|$)/i.test(c.text))
      const flight = flightCell?.text.match(/^[A-Z0-9]{2}\s*\d{0,4}/i)?.[0].replace(/\s+/g, '')
      const arr = flightCell?.text.match(/ARR\.?\s*(\d{1,2}):?(\d{2})/i)
      const time = arr ? `ARR ${arr[1].padStart(2, '0')}:${arr[2]}` : undefined
      schedule.push({ day: schedule.length + 1, date, route: flight ? `${route} (${flight})` : route, ...(time ? { time } : {}) })
      if (flight) {
        const pair = route.toUpperCase().match(/\b([A-Z]{3})(?:\([A-Z]+\))?\s*\/\s*([A-Z]{3})\b/)
        flights.push({
          date,
          route: pair ? `${pair[1]} / ${pair[2]}` : route,
          flight,
          ...(arr ? { time: ` / ${arr[1].padStart(2, '0')}:${arr[2]}` } : {}),
        })
      }
    }
  }

  return { sheet, groupName, title, stays, conditions, hotelText, warnings, nights: excelNights, area, evidence, schedule, flights, ...withPax(grid) }
}

/** Grid for one exceljs worksheet. Merged cells repeat the master value. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function worksheetGrid(ws: any): { grid: Grid; merges: string[]; marks: GridMarks } {
  const grid: Grid = []
  const marks: GridMarks = {}
  for (let r = 1; r <= ws.rowCount; r++) {
    const row: GridValue[] = []
    for (let c = 1; c <= ws.columnCount; c++) {
      const cell = ws.getCell(r, c)
      const master = cell.isMerged ? cell.master : cell
      let v = master.value
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('result' in v || 'formula' in v || 'sharedFormula' in v) v = formulaValue(ws, master)
        else if ('richText' in v) {
          const runs = v.richText as { text: string; font?: { color?: { argb?: string } } }[]
          const red = runs.filter((p) => isRed(p.font?.color?.argb)).map((p) => p.text)
          if (red.length) marks[`${r - 1}:${c - 1}`] = red
          v = runs.map((p) => p.text).join('')
        }
        else if ('text' in v) v = v.text
        else v = null
      }
      row.push(v ?? null)
    }
    grid.push(row)
  }
  const merges: string[] = Array.isArray(ws.model?.merges) ? ws.model.merges : []
  return { grid, merges, marks }
}

const invalidDate = (v: unknown) => v instanceof Date && Number.isNaN(v.getTime())

/**
 * Cached result of a formula cell. exceljs turns a cached *string* in a date-formatted cell ("02월 07일")
 * into an Invalid Date, so simple formulas such as =B10, =B10+7 or a shared =C22+1 are worked out
 * from the referenced cell instead. Anything else that cannot be read becomes empty.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function formulaValue(ws: any, cell: any, depth = 0): GridValue {
  const v = cell.value
  const plain = (x: unknown): GridValue =>
    x == null || invalidDate(x) ? null : x instanceof Date || typeof x === 'string' || typeof x === 'number' ? x : null
  if (!v || typeof v !== 'object' || v instanceof Date) return plain(v)
  if ('result' in v && v.result != null && !invalidDate(v.result)) {
    const r = v.result
    return typeof r === 'object' && !(r instanceof Date) ? null : plain(r)
  }
  const formula: unknown = cell.formula ?? v.formula
  if (depth > 20 || typeof formula !== 'string') return null
  const m = formula.match(/^=?\s*\$?([A-Z]{1,3})\$?(\d+)\s*(?:([+-])\s*(\d+(?:\.\d+)?))?\s*$/i)
  if (!m) return null
  const ref = ws.getCell(`${m[1].toUpperCase()}${m[2]}`)
  const base = formulaValue(ws, ref.isMerged ? ref.master : ref, depth + 1)
  if (!m[3]) return base
  const n = Number(m[4]) * (m[3] === '-' ? -1 : 1)
  if (base instanceof Date) return new Date(base.getTime() + n * 86400000)
  if (typeof base === 'number') return base + n
  return null
}

/** ARGB colour that reads as red (e.g. FFFF0000, FFC00000). */
function isRed(argb?: string) {
  if (!argb || !/^[0-9A-F]{8}$/i.test(argb)) return false
  const [r, g, b] = [2, 4, 6].map((i) => parseInt(argb.slice(i, i + 2), 16))
  return r >= 170 && g <= 90 && b <= 90
}

export interface ParsedWorkbook {
  orders: ParsedOrder[]
  failed: { sheet: string; code: OrderParseError['code'] }[]
}

export async function parseOrderWorkbook(file: File): Promise<ParsedWorkbook> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  // Every visible sheet, in tab order: one sheet = one group.
  // exceljs keeps the tab position in `orderNo` but leaves it out of its typings.
  const tabPos = (ws: unknown) => (ws as { orderNo?: number }).orderNo ?? 0
  const sheets = wb.worksheets.filter(Boolean).sort((a, b) => tabPos(a) - tabPos(b))
  const orders: ParsedOrder[] = []
  const failed: ParsedWorkbook['failed'] = []
  for (const ws of sheets) {
    if (ws.state && ws.state !== 'visible') continue
    try {
      const { grid, merges, marks } = worksheetGrid(ws)
      orders.push(parseOrderGrid(grid, ws.name, merges, marks))
    } catch (e) {
      if (e instanceof OrderParseError) failed.push({ sheet: ws.name, code: e.code })
      else throw e
    }
  }
  return { orders, failed }
}
