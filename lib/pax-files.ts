import type { Grid, GridValue } from './excel-order'
import type { Reservation, RoomCounts } from './types'

/**
 * Two kinds of agency files change the head count of a group before departure:
 *  - 모객현황표 (status sheet): one row per departure with PAX, T/C, 출확 — many groups per file
 *  - 루밍리스트 (rooming list): one group, the final room-by-room list
 */

const text = (v: GridValue) => (v == null ? '' : v instanceof Date ? v.toISOString() : String(v)).trim()

function toISO(v: GridValue): string | undefined {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10)
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10)
  }
  // Pasted text: 2027-01-19, 2027.01.19, 2027/1/19 (a time part may follow).
  const m = typeof v === 'string' ? v.trim().match(/^(20\d\d)[-./](\d{1,2})[-./](\d{1,2})/) : null
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return undefined
}

const num = (v: GridValue) => {
  const n = typeof v === 'number' ? v : Number(text(v).replace(/[^\d.]/g, ''))
  return Number.isFinite(n) ? n : undefined
}

/** "1001" + 13 → "100113"; "0922" + 134 → "0922134". */
export function joinRef(mmdd: GridValue, seq: GridValue) {
  const a = text(mmdd).replace(/\D/g, '')
  const s = text(seq).replace(/\D/g, '')
  if (!a) return ''
  return a.padStart(4, '0') + (s ? s.padStart(2, '0') : '')
}

/**
 * A reservation belongs to a REF when its group name contains the REF digits as one number,
 * allowing spaces or hyphens between them: "TON-011593", "TON 0115 93 EKF" and "TON 011593" all match 011593.
 */
export function matchesRef(r: Reservation, ref: string) {
  if (!ref) return false
  const digits = ref.replace(/\D/g, '')
  const pattern = digits.split('').join('[\\s-]*')
  return new RegExp(`(^|\\D)${pattern}(\\D|$)`).test(r.groupName)
}

/* ------------------------------------------------------------------ status sheet */

export interface StatusRow {
  sheet: string
  row: number
  ref: string
  departure?: string
  tourName: string
  inOut: string
  pax: number
  /** Tour conductors travelling with the group. */
  tc: number
  confirmed: boolean
  remark: string
  /** Every cell of the line, for telling which brand (KCT, TON…) the line belongs to. */
  line: string
}

/**
 * 출확 (departure confirmed): the agency marks the group with a circle, typed as O, ●, ○, ◎, ⭕ or 🔴
 * (copied from Excel the red colour is lost, the character stays), or writes 확정 / Y / V.
 */
/**
 * 출확 (departure confirmed): the agency marks the group with a RED circle. A black circle means something
 * else and is ignored, so the mark counts only when its colour is known to be red: 🔴 / ⭕ are red by
 * themselves; ●, ○, ◯, ◎, ⬤ and the letter O count only in a red font (read from the file, or from the
 * HTML Excel puts on the clipboard next to the plain text).
 */
const CIRCLE = /^(●|○|◯|◎|⬤|o)$/i
const RED_SYMBOL = /^(🔴|⭕)$/

/** Whether the cell at (row, column) of the grid is written in red. */
export type RedAt = (row: number, col: number) => boolean

export function isCircleText(v: GridValue) {
  const s = text(v).replace(/\s+/g, '')
  return CIRCLE.test(s) || RED_SYMBOL.test(s)
}

export function isRedCircle(v: GridValue, red: boolean) {
  const s = text(v).replace(/\s+/g, '')
  return RED_SYMBOL.test(s) || (red && CIRCLE.test(s))
}

/** A CSS or Excel colour (#F00, #FF0000, FFFF0000, rgb(255,0,0), red) that reads as red. */
export function isRedColor(raw: string | undefined | null) {
  if (!raw) return false
  const c = raw.trim().toLowerCase().replace(/['"]/g, '')
  if (/^(red|darkred|crimson|firebrick|orangered)$/.test(c)) return true
  let r: number, g: number, b: number
  const rgb = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/)
  if (rgb) [r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  else {
    let hex = c.replace(/^#/, '')
    if (/^[0-9a-f]{3}$/.test(hex)) hex = hex.split('').map((x) => x + x).join('')
    if (/^[0-9a-f]{8}$/.test(hex)) hex = hex.slice(2) // Excel ARGB
    if (!/^[0-9a-f]{6}$/.test(hex)) return false
    ;[r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))
  }
  return r >= 0xb0 && g <= 0x70 && b <= 0x70
}

export function isStatusSheet(grid: Grid) {
  return grid.some((row) => row.some((v) => /^TOUR\s*REF/i.test(text(v))))
}

export function parseStatusSheet(grid: Grid, sheet: string, redAt?: RedAt): StatusRow[] {
  let header = -1
  for (let r = 0; r < grid.length && header < 0; r++) if (grid[r].some((v) => /^TOUR\s*REF/i.test(text(v)))) header = r
  if (header < 0) return []
  const cells = grid[header].map(text)
  const col = (re: RegExp) => cells.findIndex((v) => re.test(v))
  const refCol = col(/^TOUR\s*REF/i)
  const dateCol = col(/출발일|^DATE/i)
  const nameCol = col(/TOUR\s*NAME|상품/i)
  const inOutCol = col(/IN-?OUT/i)
  const paxCol = col(/^PAX/i)
  const remarkCol = col(/REMARK|비고/i)

  const rows: StatusRow[] = []
  for (let r = header + 1; r < grid.length; r++) {
    const row = grid[r]
    const ref = joinRef(row[refCol] ?? null, row[refCol + 1] ?? null)
    // A REF is the departure MMDD plus the group's number; some groups have only the MMDD (KCT).
    const pax = paxCol >= 0 ? num(row[paxCol] ?? null) : undefined
    if (!ref || ref.length < 4 || (ref.length === 4 && pax == null)) continue
    rows.push({
      sheet,
      row: r + 1,
      ref,
      departure: dateCol >= 0 ? toISO(row[dateCol] ?? null) : undefined,
      tourName: nameCol >= 0 ? text(row[nameCol] ?? null) : '',
      inOut: inOutCol >= 0 ? text(row[inOutCol] ?? null) : '',
      pax: pax ?? 0,
      // The column right after PAX holds the number of tour conductors.
      tc: (paxCol >= 0 ? num(row[paxCol + 1] ?? null) : 0) ?? 0,
      // A red circle anywhere on the line (normally the 출확여부 column; a copied range may be shifted).
      confirmed: row.some((v, c) => isRedCircle(v, redAt?.(r, c) ?? false)),
      remark: remarkCol >= 0 ? text(row[remarkCol] ?? null) : '',
      line: row.map(text).join(' '),
    })
  }
  return rows
}

/** Columns of the agency's 모객현황표, in order, used when a pasted range has no header row. */
export const STATUS_SHEET_HEADER = ['NO', '출발일', 'TOUR REF NO.', '', 'TOUR NAME', 'IN-OUT', '항공', 'PAX', 'T/C', '보유좌석', 'CLIENT', 'LOCAL', '출확여부', '지역', 'REMARK']

/** Excel copies a range as tab-separated text; cells with line breaks or tabs come in double quotes. */
export function parsePastedGrid(text: string): Grid {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === '\t') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => v.trim())).map((r) => r.map((v) => (v.trim() === '' ? null : v.trim())))
}

const decodeEntities = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&')

const cssColor = (style: string | undefined) => style?.match(/(?:^|[;\s{])color\s*:\s*([^;}]+)/i)?.[1]
const attr = (attrs: string, name: string) =>
  attrs.match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((x) => x != null)

/**
 * The HTML table Excel (or Google Sheets) puts on the clipboard: cell text plus whether it is written in
 * red, from the cell's class (the <style> block), its own style, or a <font color> / <span style> inside.
 */
export function parseClipboardHtml(html: string): { grid: Grid; red: boolean[][] } | null {
  const classColor = new Map<string, string>()
  for (const m of html.matchAll(/\.([\w-]+)\s*\{([^}]*)\}/g)) {
    const c = cssColor(m[2])
    if (c) classColor.set(m[1].toLowerCase(), c)
  }
  const grid: Grid = []
  const red: boolean[][] = []
  for (const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row: GridValue[] = []
    const reds: boolean[] = []
    for (const td of tr[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const attrs = td[1]
      const inner = td[2]
      const value = decodeEntities(inner.replace(/<br[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')).trim()
      const classes = (attr(attrs, 'class') ?? '').toLowerCase().split(/\s+/)
      const colors = [
        ...classes.map((c) => classColor.get(c)),
        cssColor(attr(attrs, 'style')),
        ...[...inner.matchAll(/<font\b[^>]*color\s*=\s*["']?([^"'\s>]+)/gi)].map((m) => m[1]),
        ...[...inner.matchAll(/style\s*=\s*["']([^"']*)["']/gi)].map((m) => cssColor(m[1])),
      ]
      const span = Math.max(1, Math.min(50, Number(attr(attrs, 'colspan')) || 1))
      row.push(value === '' ? null : value)
      reds.push(colors.some(isRedColor))
      for (let i = 1; i < span; i++) {
        row.push(null)
        reds.push(false)
      }
    }
    if (row.some((v) => v != null)) {
      grid.push(row)
      red.push(reds)
    }
  }
  return grid.length ? { grid, red } : null
}

export interface PastedStatus {
  rows: StatusRow[]
  /** The range has circles but no colour information came with it, so 출확 could not be read. */
  colorUnknown: boolean
}

/**
 * Status-sheet rows from a pasted range. With the header row copied too, columns are found by name;
 * without it, the range must start at the NO column and follow the usual 모객현황표 layout.
 * The HTML copy (when the browser hands it over) supplies the colours, so only red circles count as 출확.
 */
export function parsePastedStatus(text: string, html?: string): PastedStatus | null {
  const fromHtml = html ? parseClipboardHtml(html) : null
  const grid = fromHtml?.grid ?? parsePastedGrid(text)
  if (!grid.length) return null
  const redAt: RedAt | undefined = fromHtml ? (r, c) => fromHtml.red[r]?.[c] ?? false : undefined
  const colorUnknown = !fromHtml && grid.some((row) => row.some(isCircleText))
  if (isStatusSheet(grid)) return { rows: parseStatusSheet(grid, '붙여넣기', redAt), colorUnknown }
  // No header row: the usual one goes on top, so the colour rows move down by one.
  const rows = parseStatusSheet([STATUS_SHEET_HEADER, ...grid], '붙여넣기', redAt && ((r, c) => redAt(r - 1, c)))
  return rows.length ? { rows, colorUnknown } : null
}

/** Digits of a group name, e.g. "KCT 0111 LM" → "0111", "TON 0119 96 OZR" → "011996". */
const nameDigits = (name: string) => name.replace(/\D/g, '')

/** Brand of a group name: "KCT 0111 LM" → "KCT". */
const namePrefix = (name: string) => name.trim().match(/^([A-Za-z]{2,})\s/)?.[1].toUpperCase() ?? ''

/** Route letters of a group name: "KCT 0111 LM" → "LM". */
const nameRoute = (name: string) => name.match(/(?:^|\s)([A-Z]{2})(?:\s|$)/g)?.map((x) => x.trim()) ?? []

/** IN-OUT "LIS-MAD" → "LM". */
const routeLetters = (inOut: string) => {
  const parts = inOut.toUpperCase().split(/[^A-Z]+/).filter(Boolean)
  return parts.length === 2 ? parts[0][0] + parts[1][0] : ''
}

const dayDiff = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000

/**
 * A booking whose name carries only the departure MMDD (no group number, e.g. "KCT 0111 LM") matches a
 * status-sheet line by date: same MMDD, hotel check-in within 3 days of the departure, and the route
 * letters (LM = LIS-MAD) when both sides have them.
 */
export function matchesByDate(r: Reservation, row: StatusRow, prefixes: string[] = []) {
  const mmdd = row.ref.slice(0, 4)
  // A line naming another brand ("TON …" while the booking is "KCT …") is never this booking.
  const brand = namePrefix(r.groupName)
  const words = new Set(row.line.toUpperCase().match(/[A-Z]+/g) ?? [])
  if (brand && !words.has(brand) && prefixes.some((p) => p !== brand && words.has(p))) return false
  if (nameDigits(r.groupName) !== mmdd) return false
  const departure =
    row.departure ?? (r.checkIn ? `${r.checkIn.slice(0, 4)}-${mmdd.slice(0, 2)}-${mmdd.slice(2, 4)}` : undefined)
  if (!departure || !r.checkIn || dayDiff(departure, r.checkIn) > 3) return false
  const route = routeLetters(row.inOut)
  const named = nameRoute(r.groupName)
  if (route && named.length && !named.includes(route)) return false
  return true
}

export interface StatusMatch {
  row: StatusRow
  reservation: Reservation
  /** Matched by departure date (the name has no group number): worth a look. */
  byDate: boolean
}

/**
 * Pair status-sheet lines with bookings: by the full REF first; then, for the lines left, by date for
 * bookings named with the MMDD only. A date match that is not one-to-one is not guessed: those lines are
 * returned as ambiguous.
 */
export function matchStatusRows(rows: StatusRow[], bookings: Reservation[]) {
  const pairs: StatusMatch[] = []
  const rest: StatusRow[] = []
  for (const row of rows) {
    // A REF without the group number ("0111") only says the date: that is matched by date below.
    const matched = row.ref.length > 4 ? bookings.filter((r) => matchesRef(r, row.ref)) : []
    if (matched.length) matched.forEach((reservation) => pairs.push({ row, reservation, byDate: false }))
    else rest.push(row)
  }
  const taken = new Set(pairs.map((p) => p.reservation.id))
  const prefixes = [...new Set(bookings.map((r) => namePrefix(r.groupName)).filter(Boolean))]
  const candidates = new Map(rest.map((row) => [row, bookings.filter((r) => !taken.has(r.id) && matchesByDate(r, row, prefixes))]))
  const claims = new Map<string, number>()
  for (const list of candidates.values()) for (const r of list) claims.set(r.id, (claims.get(r.id) ?? 0) + 1)
  const unmatched: StatusRow[] = []
  const ambiguous: StatusRow[] = []
  for (const [row, list] of candidates) {
    if (!list.length) unmatched.push(row)
    else if (list.length > 1 || claims.get(list[0].id)! > 1) ambiguous.push(row)
    else pairs.push({ row, reservation: list[0], byDate: true })
  }
  return { pairs, unmatched, ambiguous }
}

/* ------------------------------------------------------------------ rooming list */

export interface RoomingCount {
  ref: string
  refText: string
  /** Rooms counted from the ROOM TYPE column. */
  rooms: RoomCounts
  /** People listed (guests + conductor rows). */
  people: number
  /** TOTAL PAX as written. */
  totalPax?: number
  tc: number
  /** ROOM TYPE code as written, e.g. 110100 = twin 11 · triple 01 · single 00. */
  code?: string
  codeRooms?: RoomCounts
  codeMatches?: boolean
  /** Room labels that could not be classified. */
  unknown: string[]
}

export function isRoomingList(grid: Grid) {
  return grid.some((row) => row.some((v) => /ROOMING\s*LIST/i.test(text(v)))) ||
    grid.some((row) => row.some((v) => /^ROOM\s*TYPE$/i.test(text(v))) && row.some((v) => /^NO\.?$/i.test(text(v))))
}

/** "110100" → twin 11, triple 1, single 0. */
function decodeRoomCode(raw: string): RoomCounts | undefined {
  const d = raw.replace(/\D/g, '')
  if (!d || d.length > 6) return undefined
  const p = d.padStart(6, '0')
  return { twin: Number(p.slice(0, 2)), triple: Number(p.slice(2, 4)), single: Number(p.slice(4, 6)) }
}

export function parseRoomingList(grid: Grid): RoomingCount {
  // REF: "REF : TON 102163 - …" or a bare number line like "0922134".
  let refText = ''
  let ref = ''
  for (const row of grid) {
    const cells = row.map(text)
    const label = cells.findIndex((v) => /^REF\.?\s*:?$/i.test(v))
    if (label >= 0) {
      refText = cells.slice(label + 1).find(Boolean) ?? ''
      ref = refText.match(/(\d{5,})/)?.[1] ?? ''
      if (ref) break
    }
  }
  if (!ref) {
    for (const row of grid) {
      const v = row.map(text).find((x) => /^\d{5,}$/.test(x))
      if (v) {
        ref = v
        refText = v
        break
      }
    }
  }

  const valueAfter = (re: RegExp) => {
    for (const row of grid) {
      const cells = row.map(text)
      const i = cells.findIndex((v) => re.test(v))
      if (i >= 0) return cells.slice(i + 1).find(Boolean)
    }
    return undefined
  }
  const totalPax = num(valueAfter(/TOTAL\s*PAX/i) ?? null)
  const code = valueAfter(/ROOM\s*TYPE$/i)?.replace(/\.0+$/, '')

  let header = -1
  let typeCol = -1
  let nameCols: number[] = []
  for (let r = 0; r < grid.length && header < 0; r++) {
    const cells = grid[r].map(text)
    const t = cells.findIndex((v) => /^ROOM\s*TYPE$/i.test(v))
    if (t >= 0 && cells.some((v) => /^NO\.?$/i.test(v))) {
      header = r
      typeCol = t
      nameCols = cells.map((v, i) => (/NAME/i.test(v) ? i : -1)).filter((i) => i >= 0)
    }
  }

  const rooms: RoomCounts = { single: 0, twin: 0, triple: 0 }
  const unknown: string[] = []
  // A room label ("TWN - 1") is merged over its guests' rows, so count each label once.
  const seen = new Set<string>()
  let people = 0
  let tc = 0
  if (header >= 0) {
    for (let r = header + 1; r < grid.length; r++) {
      const cells = grid[r].map(text)
      const label = cells[typeCol] ?? ''
      if (/ROOM\s*TYPE/i.test(label)) continue // second line of a merged header
      const names = [...nameCols, typeCol + 1, typeCol + 2]
        .map((c) => cells[c] ?? '')
        .filter((n) => n && !/NAME/i.test(n))
      if (names.length) people++
      if (names.some((n) => /CONDUCTOR|T\/C|인솔/i.test(n))) tc++
      if (!label) continue
      const key = label.toUpperCase().replace(/\s+/g, '')
      if (seen.has(key)) continue
      seen.add(key)
      if (/^(TWN|TWIN|TW|DBL|DOUBLE|DB)/.test(key)) rooms.twin++
      else if (/^(TRP|TRIPLE|TPL|TR)/.test(key)) rooms.triple++
      else if (/^(SGL|SINGLE|SG|SNG)/.test(key)) rooms.single++
      else unknown.push(label)
    }
  }
  const codeRooms = code ? decodeRoomCode(code) : undefined
  const codeMatches = codeRooms
    ? codeRooms.twin === rooms.twin && codeRooms.triple === rooms.triple && codeRooms.single === rooms.single
    : undefined
  return { ref, refText, rooms, people, totalPax, tc, code, codeRooms, codeMatches, unknown }
}

/* ------------------------------------------------------------------ helpers */

export const DEFAULT_BLOCK: RoomCounts = { single: 3, twin: 15, triple: 0 }

/** Twins always kept on top of one twin per two guests, in case of last-minute changes. */
export const SPARE_TWINS = 2
/**
 * Head counts move a lot until a month before departure: rooms are added whenever more guests sign up, but
 * twins held are only reduced from this many days before departure.
 */
export const REDUCE_FROM_DAYS = 32

/** Days left before departure, counted on the hotels' calendar (Madrid), the same way the database does. */
export function daysToDeparture(checkIn: string, now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(now)
  return Math.round((Date.parse(`${checkIn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** From this many days before departure, a group without 출확 must be checked with the agency. */
export const DEPARTURE_CHECK_DAYS = 30

/**
 * 출확 check due: not cancelled, departure not confirmed, departure within 30 days (and not past).
 * The agency then says whether the group goes; if not, the hotels are cancelled.
 */
export function needsDepartureCheck(r: Reservation, now = new Date()) {
  if (r.status === 'cancelled' || r.departureConfirmed) return false
  const days = daysToDeparture(r.checkIn, now)
  return days >= 0 && days <= DEPARTURE_CHECK_DAYS
}

/** Twins needed for a head count: one per two guests (rounded up) plus the spare. */
export function twinsNeeded(pax: number) {
  return Math.ceil(Math.max(pax, 0) / 2) + SPARE_TWINS
}

/** The block asked for a new order: the standard block, with more twins when its head count needs them. */
export function orderRooms(pax?: number): RoomCounts {
  return pax && pax > 0 ? { ...DEFAULT_BLOCK, twin: Math.max(DEFAULT_BLOCK.twin, twinsNeeded(pax)) } : { ...DEFAULT_BLOCK }
}

/**
 * Core rule: twins held at a hotel are never reduced more than 32 days before departure,
 * unless the departure is confirmed (출확): then the head count is final and the block follows it.
 */
export function twinReductionTooEarly(heldTwin: number, nextTwin: number, days: number, departureConfirmed = false) {
  return nextTwin < heldTwin && days > REDUCE_FROM_DAYS && !departureConfirmed
}

export type StatusAction = 'increase' | 'decrease' | 'hold' | 'none' | 'zero'

/**
 * What a weekly status sheet line means for a group's block (twins only; singles and triples follow
 * the rooming list): twins needed = guests / 2 rounded up, plus two spare.
 *  - more needed than held → increase, whenever it is
 *  - fewer needed, departure within 32 days or confirmed (출확) → reduce to the need (spare kept)
 *  - fewer needed, departure further away and not confirmed → keep the block
 */
export function statusSheetProposal(current: RoomCounts, pax: number, daysToDeparture: number, departureConfirmed = false) {
  const needed: RoomCounts = { ...current, twin: twinsNeeded(pax) }
  let action: StatusAction
  if (pax <= 0) action = 'zero'
  else if (needed.twin > current.twin) action = 'increase'
  else if (needed.twin === current.twin) action = 'none'
  else action = daysToDeparture <= REDUCE_FROM_DAYS || departureConfirmed ? 'decrease' : 'hold'
  const rooms = action === 'increase' || action === 'decrease' ? needed : current
  return { action, needed, rooms, apply: action === 'increase' || action === 'decrease' }
}

export function sameRooms(a: RoomCounts, b: RoomCounts) {
  return a.single === b.single && a.twin === b.twin && a.triple === b.triple
}
