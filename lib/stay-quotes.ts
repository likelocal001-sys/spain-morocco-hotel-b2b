// Candidate hotels' prices for one stay (supabase/migrations/20270111_stay_quotes.sql): while several hotels are
// asked, each answer is written down with that day's prices for that group, compared, and one is chosen.
// That group's prices win over the hotel's season rates, which change with weekdays, weekends and festivals.
import { assignHotelPatch } from './inquiries'
import type { CheckRecord, Hotel, NegotiationStep, Reservation, RoomCounts, RoomType, StaffRef, StayNegotiation } from './types'

/** Turns the candidate list off everywhere (the saved answers stay in their table). */
export const STAY_QUOTES_ENABLED = true

export type QuoteBoard = 'bb' | 'hb' | 'ro'

export interface StayQuote {
  id: number
  reservationId: string
  stayId: string
  hotelId: string
  rates: Partial<Record<RoomType, number>>
  board?: QuoteBoard
  note: string
  /** The hotel's emailed answer as pasted, kept to check the prices against. */
  mailText: string
  createdAt: string
  createdByName: string
  updatedAt: string
  updatedByName: string
}

export interface StayQuoteRow {
  id: number
  reservation_id: string
  stay_id: string
  hotel_id: string
  rates: Partial<Record<RoomType, number>> | null
  board: QuoteBoard | null
  note: string | null
  mail_text: string | null
  created_at: string
  created_by_name: string | null
  updated_at: string
  updated_by_name: string | null
}

const TYPES: RoomType[] = ['single', 'twin', 'triple']

export function stayQuoteFromRow(row: StayQuoteRow): StayQuote {
  const rates: StayQuote['rates'] = {}
  for (const k of TYPES) {
    const v = row.rates?.[k]
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) rates[k] = v
  }
  return {
    id: row.id,
    reservationId: row.reservation_id,
    stayId: row.stay_id,
    hotelId: row.hotel_id,
    rates,
    board: row.board ?? undefined,
    note: row.note ?? '',
    mailText: row.mail_text ?? '',
    createdAt: row.created_at,
    createdByName: row.created_by_name ?? '',
    updatedAt: row.updated_at,
    updatedByName: row.updated_by_name ?? '',
  }
}

/** The room types this group needs that the hotel gave no price for. */
export const missingRates = (q: Pick<StayQuote, 'rates'>, rooms: RoomCounts) => TYPES.filter((k) => rooms[k] > 0 && q.rates[k] == null)

/** One night for the whole group at this hotel's prices; undefined while a needed room type has no price. */
export function quoteNightly(q: Pick<StayQuote, 'rates'>, rooms: RoomCounts): number | undefined {
  if (missingRates(q, rooms).length) return undefined
  const sum = TYPES.reduce((s, k) => s + (rooms[k] > 0 ? (q.rates[k] ?? 0) * rooms[k] : 0), 0)
  return sum > 0 ? sum : undefined
}

/** Cheapest first; answers without every needed price last, then by the time they came in. */
export function sortQuotes<Q extends Pick<StayQuote, 'rates' | 'createdAt'>>(quotes: Q[], rooms: RoomCounts): Q[] {
  return [...quotes].sort((a, b) => {
    const x = quoteNightly(a, rooms)
    const y = quoteNightly(b, rooms)
    if (x == null && y == null) return a.createdAt.localeCompare(b.createdAt)
    if (x == null) return 1
    if (y == null) return -1
    return x - y || a.createdAt.localeCompare(b.createdAt)
  })
}

/**
 * Choosing an answer: the stay gets that hotel with the prices it gave for this group, and steps 1 (quote asked)
 * and 2 (quote received) are ticked by the person choosing.
 */
export function chooseQuotePatch(
  r: Reservation,
  stayId: string,
  quote: Pick<StayQuote, 'hotelId' | 'rates'>,
  hotelById: (id?: string) => Hotel | undefined,
  by: StaffRef,
  at = new Date().toISOString(),
): Partial<Reservation> {
  const base = assignHotelPatch(r, stayId, quote.hotelId, hotelById)
  const current: StayNegotiation = base.negotiation?.[stayId] ?? { steps: [] }
  const record: CheckRecord = { at, byId: by.id, byName: by.name }
  const checks: StayNegotiation['checks'] = {
    ...current.checks,
    quoteRequested: current.checks?.quoteRequested ?? record,
    quoteReceived: record,
  }
  const add: NegotiationStep[] = ['quoteRequested', 'quoteReceived']
  const negotiation = {
    ...base.negotiation,
    [stayId]: {
      ...current,
      steps: [...new Set([...current.steps, ...add])],
      checks,
      rates: { ...quote.rates },
      rate: undefined,
      ratesSource: 'candidate' as const,
    },
  }
  return { ...base, negotiation, ...(r.status === 'pending' ? { status: 'in_progress' as const } : {}) }
}

// --- Reading a pasted hotel email (in the browser only: the text is never sent anywhere) ---

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

/** Room words in Spanish, Portuguese, French and English, as hotels write them. Single first: "doble uso individual" is a single. */
const ROOM_WORDS: [RoomType, RegExp][] = [
  ['single', /\b(doble uso individual|dui|d\.u\.i\.|uso individual|individual(es)?|singles?|sgl|sencillas?|chambres? simples?|quartos? singles?)\b/],
  ['triple', /\b(triples?|tpl|trp|chambres? triples?|quartos? triplos?|triplos?)\b/],
  ['twin', /\b(dobles?|doubles?|twins?|twn|dbl|matrimonio|chambres? doubles?|quartos? duplos?|duplos?)\b/],
]

// Whole phrases first; the short codes (AD, MP, SA…) only when no phrase says it.
const BOARD_WORDS: [QuoteBoard, RegExp][] = [
  ['hb', /\b(media pension|half board|demi[- ]pension|meia pensao)\b/],
  ['ro', /\b(solo alojamiento|room only|sin desayuno|so alojamento|sans petit[- ]dejeuner)\b/],
  ['bb', /\b(alojamiento y desayuno|desayuno incluido|con desayuno|bed (and|&) breakfast|breakfast included|petit[- ]dejeuner inclus|pequeno[- ]almoco incluido)\b/],
  ['hb', /\b(mp|hb)\b/],
  ['bb', /\b(ad|bb)\b/],
  ['ro', /\b(sa|ro)\b/],
]

/** "120", "120,50", "1.250,00", "1,250.00" → a number. */
function amountOf(raw: string): number | undefined {
  let s = raw.replace(/\s/g, '')
  if (/^\d{1,3}([.,]\d{3})+([.,]\d{1,2})?$/.test(s)) {
    const dec = s.match(/[.,](\d{1,2})$/)
    const int = (dec ? s.slice(0, -dec[0].length) : s).replace(/[.,]/g, '')
    s = dec ? `${int}.${dec[1]}` : int
  } else s = s.replace(',', '.')
  const v = Number(s)
  return Number.isFinite(v) && v > 0 ? v : undefined
}

/** The first price on a line after a room word: skips room counts ("10 dobles") and dates. */
function priceAfter(line: string, from: number): number | undefined {
  const rest = line.slice(from)
  for (const m of rest.matchAll(/(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/g)) {
    const after = rest.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 2)
    const before = rest.slice(Math.max(0, (m.index ?? 0) - 1), m.index ?? 0)
    if (/^[/.-]\d/.test(after) || before === '/') continue // a date
    const v = amountOf(m[0])
    if (v != null && v >= 10) return v
  }
  return undefined
}

export type ReadIssue =
  /** Different prices for one room type (by date, by board, per option): left empty. */
  | { code: 'conflict'; type: RoomType; values: number[] }
  /** The price is per person, not per room: left empty. */
  | { code: 'perPerson'; type: RoomType; line: string }
  /** A supplement or extra on a room line ("suplemento individual 40 €"): left empty. */
  | { code: 'supplement'; type: RoomType; line: string }
  /** Several meal bases offered: left empty. */
  | { code: 'board' }
  /** The text names more than one of our hotels: left empty. */
  | { code: 'hotel' }

export interface ReadQuote {
  hotelId?: string
  rates: Partial<Record<RoomType, number>>
  /** The line of the email each price was read from, as written. */
  sources: Partial<Record<RoomType, string>>
  board?: QuoteBoard
  issues: ReadIssue[]
}

const PER_PERSON = /\b(por persona|per person|par personne|por pessoa|pax|p\/p|pp|per pax|por pax)\b/
const SUPPLEMENT = /\b(suplementos?|supplements?|supl|extras?|tasas?|taxe?s?|parking|cunas?|cama supletoria|descuentos?|discount)\b/

/**
 * What a hotel's emailed answer says: which hotel (by its contact address, its domain or its name), the price of
 * each room type and the meal basis. Hotels write in every format, so anything not certain is left empty and
 * reported: a wrong price filled in silently is worse than an empty box. Staff check every value before saving.
 */
export function readQuoteText(text: string, hotels: Pick<Hotel, 'id' | 'nameEs' | 'contacts'>[]): ReadQuote {
  const original = text.split(/\r?\n/)
  const t = fold(text)
  const lines = t.split(/\r?\n/)
  const issues: ReadIssue[] = []
  const found: Partial<Record<RoomType, { value: number; line: string }[]>> = {}
  const unsure = new Set<RoomType>()
  lines.forEach((line, i) => {
    for (const [type, word] of ROOM_WORDS) {
      // "doble uso individual" also contains "doble": it is a single, so it is blanked out for the others.
      const seen = type === 'single' ? line : line.replace(ROOM_WORDS[0][1], (w) => ' '.repeat(w.length))
      const m = seen.match(word)
      if (!m) continue
      const v = priceAfter(seen, (m.index ?? 0) + m[0].length)
      if (v == null) continue
      const src = original[i]?.trim() ?? ''
      if (PER_PERSON.test(line)) {
        unsure.add(type)
        issues.push({ code: 'perPerson', type, line: src })
      } else if (SUPPLEMENT.test(seen.slice(0, (m.index ?? 0) + m[0].length + (seen.slice((m.index ?? 0) + m[0].length).search(/\d/) + 1 || 0)))) {
        unsure.add(type)
        issues.push({ code: 'supplement', type, line: src })
      } else (found[type] ??= []).push({ value: v, line: src })
    }
  })
  const rates: ReadQuote['rates'] = {}
  const sources: ReadQuote['sources'] = {}
  for (const type of TYPES) {
    const list = found[type] ?? []
    const values = [...new Set(list.map((x) => x.value))]
    if (unsure.has(type) || values.length === 0) continue
    if (values.length > 1) {
      issues.push({ code: 'conflict', type, values })
      continue
    }
    rates[type] = values[0]
    sources[type] = list[0].line
  }

  // The meal basis: phrases first, short codes only when no phrase says it; two different bases → empty.
  const phrases = new Set(BOARD_WORDS.slice(0, 3).filter(([, w]) => w.test(t)).map(([b]) => b))
  const codes = new Set(BOARD_WORDS.slice(3).filter(([, w]) => w.test(t)).map(([b]) => b))
  const boards = phrases.size ? phrases : codes
  let board: QuoteBoard | undefined
  if (boards.size === 1) board = [...boards][0]
  else if (boards.size > 1) issues.push({ code: 'board' })

  // The hotel: by a contact address, else by the domain of one, else by its name; more than one → empty.
  const emails = new Set([...t.matchAll(/[\w.+-]+@([\w-]+\.)+[a-z]{2,}/g)].map((m) => m[0]))
  const domains = new Set([...emails].map((e) => e.split('@')[1]))
  const COMMON = /^(gmail|hotmail|outlook|yahoo|icloud|live|me|msn|aol|lusanova|hotusagroups|hotusa)\./
  const ids = (list: { id: string }[]) => [...new Set(list.map((h) => h.id))]
  const byEmail = ids(hotels.filter((h) => h.contacts?.some((c) => c.email && emails.has(c.email.trim().toLowerCase()))))
  const byDomain = ids(
    hotels.filter((h) =>
      h.contacts?.some((c) => {
        const d = c.email?.trim().toLowerCase().split('@')[1]
        return d && !COMMON.test(d) && domains.has(d)
      }),
    ),
  )
  const named = hotels.filter((h) => fold(h.nameEs).trim().length >= 5 && t.includes(fold(h.nameEs).trim()))
  // A name inside a longer name found too ("Sevilla" in "Hotel Sevilla Center") is not a second hotel.
  const byName = ids(named.filter((h) => !named.some((o) => o.id !== h.id && fold(o.nameEs).includes(fold(h.nameEs)) && o.nameEs.length > h.nameEs.length)))
  let hotelId: string | undefined
  for (const level of [byEmail, byDomain, byName]) {
    if (level.length === 1) {
      hotelId = level[0]
      break
    }
    if (level.length > 1) {
      issues.push({ code: 'hotel' })
      break
    }
  }
  return { hotelId, rates, sources, board, issues }
}
