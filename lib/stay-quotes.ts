// Hotels' quotes for one stay (supabase/migrations/20270113_stay_quotes.sql), typed by staff from the hotels'
// emails like the staff's comparison spreadsheet: compared cheapest first, and one is chosen.
// That group's prices win over the hotel's season rates, which change with weekdays, weekends and festivals.
import { noDepositGroup } from '@/lib/hotel-deposit'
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
  vatIncluded?: boolean
  /** One free place every `every` paying guests (`free` places). */
  foc?: { every: number; free: number }
  /** Rooms the hotel can hold for the group. */
  blockRooms?: number
  /** Deposit, % of the total. */
  deposit?: number
  conditions: string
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
  vat_included: boolean | null
  foc_every: number | null
  foc_free: number | null
  block_rooms: number | null
  deposit: number | string | null
  conditions: string | null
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
    vatIncluded: row.vat_included ?? undefined,
    foc: row.foc_every && row.foc_free ? { every: row.foc_every, free: row.foc_free } : undefined,
    blockRooms: row.block_rooms ?? undefined,
    deposit: row.deposit == null ? undefined : Number(row.deposit),
    conditions: row.conditions ?? '',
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
  quote: Pick<StayQuote, 'hotelId' | 'rates'> & Partial<Pick<StayQuote, 'deposit' | 'vatIncluded' | 'board' | 'foc'>>,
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
      // The formal quote of step 4 starts from this deposit; until then nothing of it reaches the agency.
      // A hotel group whose deposit the agency arranges itself never gets one from here.
      ...(noDepositGroup(hotelById(quote.hotelId)) && !current.quote
        ? { deposit: 0 }
        : quote.deposit != null && !current.quote
          ? { deposit: quote.deposit }
          : {}),
      // The VAT and free-room rule of this group's answer, until step 4's conditions email replaces them.
      ...(!current.quote && quote.vatIncluded != null ? { vatIncluded: quote.vatIncluded } : {}),
      ...(!current.quote && quote.board ? { board: quote.board } : {}),
      ...(!current.quote && quote.foc ? { foc: { every: quote.foc.every, free: quote.foc.free }, focNone: undefined } : {}),
      ratesSource: 'candidate' as const,
    },
  }
  return { ...base, negotiation, ...(r.status === 'pending' ? { status: 'in_progress' as const } : {}) }
}

/** Rooms the group needs that the hotel cannot hold (0 when it holds them all or did not say). */
export function blockShortfall(q: Pick<StayQuote, 'blockRooms'>, rooms: RoomCounts) {
  const need = rooms.single + rooms.twin + rooms.triple
  return q.blockRooms == null ? 0 : Math.max(0, need - q.blockRooms)
}

/** Where the conditions typed at step 4 differ from the answer chosen in the comparison table. */
export type QuoteDiff =
  | { code: 'rate'; type: RoomType; quoted: number; typed: number }
  | { code: 'vat'; quoted: boolean; typed: boolean }
  | { code: 'foc'; quoted?: { every: number; free: number }; typed?: { every: number; free: number } }
  | { code: 'deposit'; quoted: number; typed: number }
  | { code: 'board'; quoted: QuoteBoard; typed: QuoteBoard }

export function quoteDiffs(
  typed: {
    rates: Partial<Record<RoomType, number>>
    vatIncluded?: boolean
    board?: QuoteBoard
    foc?: { every: number; free: number }
    focNone?: boolean
    deposit?: number
  },
  quote: Pick<StayQuote, 'rates' | 'vatIncluded' | 'board' | 'foc' | 'deposit'> | undefined,
  used: RoomType[],
): QuoteDiff[] {
  if (!quote) return []
  const out: QuoteDiff[] = []
  for (const type of used) {
    const q = quote.rates[type]
    const v = typed.rates[type]
    if (q != null && v != null && Math.abs(q - v) > 0.004) out.push({ code: 'rate', type, quoted: q, typed: v })
  }
  if (quote.vatIncluded != null && typed.vatIncluded != null && quote.vatIncluded !== typed.vatIncluded)
    out.push({ code: 'vat', quoted: quote.vatIncluded, typed: typed.vatIncluded })
  const tf = typed.focNone ? undefined : typed.foc && typed.foc.every > 0 && typed.foc.free > 0 ? typed.foc : undefined
  if (quote.foc && (typed.focNone || tf) && (!tf || tf.every !== quote.foc.every || tf.free !== quote.foc.free))
    out.push({ code: 'foc', quoted: quote.foc, typed: tf && { every: tf.every, free: tf.free } })
  if (quote.board && typed.board && quote.board !== typed.board) out.push({ code: 'board', quoted: quote.board, typed: typed.board })
  if (quote.deposit != null && typed.deposit != null && quote.deposit !== typed.deposit)
    out.push({ code: 'deposit', quoted: quote.deposit, typed: typed.deposit })
  return out
}
