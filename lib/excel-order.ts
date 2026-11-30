import type { SpecialCondition } from './types'

/**
 * Reads agency order sheets in the TON format ("ATTN / FROM / REF … HOTEL 날짜 | 지역 | 호텔").
 * One worksheet = one group. Only the FROM, REF and HOTEL table are used.
 */

export type GridValue = string | number | Date | null
/** Rows × columns, merged cells already filled with the master cell's value. */
export type Grid = GridValue[][]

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
  /** Problems the agency should look at before ordering. */
  warnings: OrderWarning[]
}

export interface ExcelNight {
  date: string
  /** Region as written, e.g. "MAD". */
  region: string
  /** City it was read as. */
  city: string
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
}

/** Known city for a code or name, or undefined. */
export function cityFromCode(raw: string): string | undefined {
  const v = raw.trim()
  return CITY_CODES[v.toUpperCase()] ?? CITY_NAMES[v.toLowerCase()]
}

const text = (v: GridValue) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v)).trim()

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
export function readHotelText(raw: string): { stars?: number; conditions: SpecialCondition[] } {
  const s = raw.toUpperCase()
  const conditions: SpecialCondition[] = []
  const id = () => Math.random().toString(36).slice(2, 10)
  const parador = s.match(/PARADOR\S*\s*\(\s*(\d+)\s*N/)
  if (parador) conditions.push({ id: id(), kind: 'parador', nights: Number(parador[1]), cities: [] })
  else if (/PARADOR|파라도르/.test(s)) conditions.push({ id: id(), kind: 'parador', nights: 1, cities: [] })
  const five = s.match(/5\s*(?:\*|성급?|STAR)[^()+]*\(\s*(\d+)\s*N/)
  if (five) conditions.push({ id: id(), kind: 'fiveStar', nights: Number(five[1]), cities: [] })
  // The base grade is the one that is not tied to a night count, e.g. "ALL 4*" / "4성급".
  const all = s.match(/ALL\s*(\d)\s*\*/) ?? s.match(/전일정\s*(\d)\s*성/) ?? s.match(/(\d)\s*성급/)
  const stars = all ? Number(all[1]) : undefined
  return { stars: stars && stars >= 2 && stars <= 5 ? stars : undefined, conditions }
}

export function parseOrderGrid(grid: Grid, sheet: string): ParsedOrder {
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
  if (header < 0) throw new OrderParseError('noHotelTable', sheet)

  const nights: { date: string; city: string; hotel: string }[] = []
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
    nights.push({ date, city, hotel: text(row[hotelCol] ?? null) })
  }
  if (!nights.length) throw new OrderParseError('noNights', sheet)

  // The instruction that appears most often is the general rule; any other text is a per-night note.
  const counts = new Map<string, number>()
  for (const n of nights) counts.set(n.hotel, (counts.get(n.hotel) ?? 0) + 1)
  const hotelText = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
  const { stars = 4, conditions } = readHotelText(hotelText)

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
  return { sheet, groupName, title, stays, conditions, hotelText, warnings, nights: excelNights }
}

/** Grid for one exceljs worksheet. Merged cells repeat the master value. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function worksheetGrid(ws: any): Grid {
  const grid: Grid = []
  for (let r = 1; r <= ws.rowCount; r++) {
    const row: GridValue[] = []
    for (let c = 1; c <= ws.columnCount; c++) {
      const cell = ws.getCell(r, c)
      const master = cell.isMerged ? cell.master : cell
      let v = master.value
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('result' in v) v = v.result
        else if ('richText' in v) v = v.richText.map((p: { text: string }) => p.text).join('')
        else if ('text' in v) v = v.text
        else v = null
      }
      row.push(v ?? null)
    }
    grid.push(row)
  }
  return grid
}

export interface ParsedWorkbook {
  orders: ParsedOrder[]
  failed: { sheet: string; code: OrderParseError['code'] }[]
  /** Sheets in the file that were not read (only the open sheet is used). */
  otherSheets: number
}

export async function parseOrderWorkbook(file: File): Promise<ParsedWorkbook> {
  const ExcelJS = (await import('exceljs')).default
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  // Only the sheet that is open when the file is opened in Excel (the active tab), or the first visible one.
  const sheets = wb.worksheets.filter(Boolean).sort((a, b) => a.orderNo - b.orderNo)
  const visible = (ws: (typeof sheets)[number]) => !ws.state || ws.state === 'visible'
  const activeIndex = Number(wb.views?.[0]?.activeTab ?? 0)
  const ws = (visible(sheets[activeIndex] ?? sheets[0]) ? sheets[activeIndex] : undefined) ?? sheets.find(visible)
  if (!ws) return { orders: [], failed: [], otherSheets: 0 }
  const otherSheets = sheets.length - 1
  try {
    return { orders: [parseOrderGrid(worksheetGrid(ws), ws.name)], failed: [], otherSheets }
  } catch (e) {
    if (e instanceof OrderParseError) return { orders: [], failed: [{ sheet: ws.name, code: e.code }], otherSheets }
    throw e
  }
}
