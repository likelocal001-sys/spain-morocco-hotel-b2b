// What the agency sees of each stay's hotel, and its final say on it. We block a hotel first (to hold the
// rooms), then record this booking's quote (rates of these dates, deposit, the hotel's email and the date the
// block expires); the agency is notified and confirms the hotel, or turns it down with a reason. While a hotel
// is only being negotiated the agency sees "(negotiating)", never the name. Nothing that costs money (the
// hotel's invoice, the final confirmation of the booking) goes ahead before the agency's confirmation.
import { cityCurrency } from './currency'
import { stayRooms } from './stay-rooms'
import { confirmSchedule } from './confirm-mail'
import { getStays, isBlockSecured, nightsBetween } from './format'
import { billTerms, stayBill } from './stay-bill'
import type { AttachedFile, CheckRecord, Hotel, Reservation, Stay, StayNegotiation } from './types'

/** Every capture of an email, in order: the first file and any further screenshots. */
/**
 * Every invoice the stay's hotel sent, oldest first: the earlier ones, then the current one (step 5). Numbered
 * 1, 2, 3… on screen.
 */
export function invoiceVersions(n?: Pick<StayNegotiation, 'steps' | 'checks' | 'invoiceHistory'>): CheckRecord[] {
  if (!n) return []
  const current = n.steps?.includes('invoiceReceived') ? n.checks?.invoiceReceived : undefined
  return [...(n.invoiceHistory ?? []), ...(current ? [current] : [])].filter((v) => recordFiles(v).length > 0)
}

export function recordFiles(rec: Pick<CheckRecord, 'evidence' | 'extra'> | undefined): AttachedFile[] {
  return rec?.evidence ? [rec.evidence, ...(rec.extra ?? [])] : []
}

/**
 * What the agency's answer is tied to: the quote's capture paths (as public.quote_key builds it). Adding,
 * removing or replacing a screenshot is a new quote for the agency to look at.
 */
export function quoteKey(quote: Pick<CheckRecord, 'evidence' | 'extra'> | undefined): string | undefined {
  if (!quote?.evidence?.path) return undefined
  return [quote.evidence.path, ...(quote.extra ?? []).map((f) => f.path).filter(Boolean)].join('|')
}

/** The hotel is booked for this stay: the agency may see which one it is. */
export const hotelBooked = (r: Reservation, stay: Pick<Stay, 'id' | 'hotelId'>) =>
  Boolean(stay.hotelId) && (r.status === 'confirmed' || isBlockSecured(r, stay.id))

/** Single and twin rate of the stay: as quoted, else the hotel's own rates. */
export function stayRates(r: Reservation, stay: Pick<Stay, 'id'>, hotel?: Pick<Hotel, 'rates'>) {
  const n = r.negotiation?.[stay.id]
  return {
    single: n?.rates?.single ?? n?.rate ?? hotel?.rates?.single,
    twin: n?.rates?.twin ?? n?.rate ?? hotel?.rates?.twin,
  }
}

/**
 * What the hotel's invoice for the stay should come to: the rates the agency confirmed (else this booking's quote,
 * else the hotel's), less free rooms, plus VAT when the rates had none. Undefined when a booked room has no rate.
 */
export function expectedInvoice(r: Reservation, stay: Stay, hotel?: Hotel) {
  const n = r.negotiation?.[stay.id]
  const a = r.hotelApprovals?.[stay.id]
  const approved = a && hotel && a.hotelId === hotel.id ? a : undefined
  const quoted = stayRates(r, stay, hotel)
  const rates = {
    single: approved?.single ?? quoted.single,
    twin: approved?.twin ?? quoted.twin,
    triple: n?.rates?.triple ?? n?.rate ?? hotel?.rates?.triple,
  }
  return stayBill(rates, stayRooms(r, stay), nightsBetween(stay.checkIn, stay.checkOut), billTerms(hotel, n, stay.city))
}

/**
 * - unassigned / negotiating: nothing for the agency to decide yet
 * - noQuote: booked, but this booking's quote is not recorded yet
 * - pending: waiting for the agency to confirm (or turn down)
 * - internal: a Moroccan hotel waiting for the manager's check (see internalCheck)
 * - approved: the agency confirmed this hotel at these rates, deposit and email
 * - rejected: the agency turned this hotel (this quote) down
 */
export type ApprovalState = 'negotiating' | 'unassigned' | 'noQuote' | 'pending' | 'internal' | 'approved' | 'rejected'

/**
 * Moroccan hotels are checked inside, not by the agency: Morocco is sold as one package price and TON EURASIA
 * settles the hotels through Korea, so the agency never sees what they cost. Once blocked with its quote, the
 * manager confirms the hotel (state 'internal' until then); the agency sees only its name and that it is confirmed.
 */
export const internalCheck = (stay: Pick<Stay, 'city'>) => cityCurrency(stay.city) === 'MAD'

/** The agency's confirmation counts only for the hotel, rates, deposit and email it was given for. */
export function approvalState(r: Reservation, stay: Stay, hotel?: Hotel): ApprovalState {
  if (!stay.hotelId) return 'unassigned'
  if (!hotelBooked(r, stay)) return 'negotiating'
  const n = r.negotiation?.[stay.id]
  const a = r.hotelApprovals?.[stay.id]
  // The agency's copy of a Moroccan stay carries no costs: only whether the manager confirmed the hotel.
  if (n?.hidden || a?.hidden) return a?.hidden && a.hotelId === stay.hotelId ? 'approved' : 'internal'
  const rates = stayRates(r, stay, hotel)
  const quoteSame = !n?.quote || ((a?.deposit ?? 0) === (n.deposit ?? 0) && a?.quotePath === quoteKey(n.quote))
  if (a && a.hotelId === stay.hotelId && a.single === rates.single && a.twin === rates.twin && quoteSame) return 'approved'
  if (!n?.quote) return 'noQuote'
  const no = r.hotelRejections?.[stay.id]
  if (no && no.hotelId === stay.hotelId && no.quotePath === quoteKey(n.quote)) return 'rejected'
  return internalCheck(stay) ? 'internal' : 'pending'
}

/** Booked hotels waiting for the agency's confirmation. */
export function staysToApprove(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  if (r.status === 'cancelled') return []
  return getStays(r).filter((s) => approvalState(r, s, hotelById(s.hotelId)) === 'pending')
}

/** Every stay has a booked hotel and the agency confirmed them all. */
export function allApproved(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  const stays = getStays(r)
  return stays.length > 0 && stays.every((s) => approvalState(r, s, hotelById(s.hotelId)) === 'approved')
}

/** The date the agency must answer by: on the schedule, the D-30 automatic confirmation; otherwise the date given. */
export function confirmDeadline(r: Reservation, stayId: string) {
  const s = confirmSchedule(r)
  if (s.auto) return { date: s.autoOn, auto: true }
  const by = r.negotiation?.[stayId]?.confirmBy
  return by ? { date: by, auto: false } : undefined
}

/** Days left to confirm (negative = the date has passed), when there is a date. */
export function daysToConfirm(r: Reservation, stayId: string, today = new Date().toISOString().slice(0, 10)) {
  const by = confirmDeadline(r, stayId)?.date
  if (!by) return undefined
  const [y1, m1, d1] = by.split('-').map(Number)
  const [y2, m2, d2] = today.split('-').map(Number)
  return Math.round((Date.UTC(y1, m1 - 1, d1) - Date.UTC(y2, m2 - 1, d2)) / 86_400_000)
}

/**
 * What the hotels the agency confirmed cost in all: for each confirmed stay, rooms × the rates it confirmed ×
 * nights. Stays still negotiated, waiting or turned down are left out; `unpriced` counts confirmed stays
 * whose rate for a booked room type is missing. `total` is in euros, `mad` the Moroccan stays in dirhams.
 */
export function confirmedHotelsTotal(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  const stays = getStays(r)
  let total = 0
  let mad = 0
  let confirmed = 0
  let unpriced = 0
  for (const stay of stays) {
    const hotel = hotelById(stay.hotelId)
    if (approvalState(r, stay, hotel) !== 'approved') continue
    confirmed++
    const a = r.hotelApprovals?.[stay.id]
    // The agency's copy of a Moroccan hotel has no price: it is in the package, not in the agency's hotel total.
    if (a?.hidden) continue
    const n = r.negotiation?.[stay.id]
    const rates = { single: a?.single, twin: a?.twin, triple: n?.rates?.triple ?? n?.rate ?? hotel?.rates?.triple }
    const sum = stayBill(rates, stayRooms(r, stay), nightsBetween(stay.checkIn, stay.checkOut), billTerms(hotel, n, stay.city))?.total
    if (sum === undefined) unpriced++
    else if (cityCurrency(stay.city) === 'MAD') mad += sum
    else total += sum
  }
  // Moroccan hotels are priced in dirhams: their sum is kept apart from the euros.
  return { total: Math.round(total * 100) / 100, mad: Math.round(mad * 100) / 100, confirmed, stays: stays.length, unpriced }
}

export interface RoomLine {
  type: 'single' | 'twin' | 'triple'
  rooms: number
  /** Price per room and night; undefined when the hotel gave none for this type. */
  rate?: number
  /** rooms × rate × nights. */
  amount?: number
}

/**
 * What the group books at one hotel: each stay there with rooms × rate × nights per room type, and the total.
 * Rates as the stay shows them (this booking's quote, else the hotel's rates). `complete` is false when a booked
 * room type has no rate. `bookedOnly` (the agency): only the stays where this hotel is booked, as the agency sees them.
 */
export function hotelBill(r: Reservation, hotel: Hotel, { bookedOnly = false }: { bookedOnly?: boolean } = {}) {
  const types = ['single', 'twin', 'triple'] as const
  const stays = getStays(r)
    .filter((s) => s.hotelId === hotel.id && (!bookedOnly || hotelBooked(r, s)))
    .map((stay) => {
      const nights = nightsBetween(stay.checkIn, stay.checkOut)
      const base = stayRates(r, stay, hotel)
      const n = r.negotiation?.[stay.id]
      const rates = { ...base, triple: n?.rates?.triple ?? n?.rate ?? hotel.rates?.triple }
      const held = stayRooms(r, stay)
      const lines: RoomLine[] = types
        .filter((type) => (held?.[type] ?? 0) > 0)
        .map((type) => {
          const rate = rates[type]
          const rooms = held[type]
          return { type, rooms, rate, amount: rate == null ? undefined : Math.round(rate * rooms * nights * 100) / 100 }
        })
      // Free rooms come off and VAT is added as the hotel will invoice them.
      const bill = stayBill(rates, held, nights, billTerms(hotel, n, stay.city))
      const total = bill?.total ?? lines.reduce((sum, l) => sum + (l.amount ?? 0), 0)
      return {
        stay,
        nights,
        lines,
        foc: bill?.foc,
        vatAdded: bill?.vatAdded,
        total: Math.round(total * 100) / 100,
        complete: lines.every((l) => l.amount != null),
      }
    })
  const total = Math.round(stays.reduce((sum, s) => sum + s.total, 0) * 100) / 100
  return { stays, total, complete: stays.every((s) => s.complete) }
}

/** The hotel asks for a deposit before the stay (at the % the agency confirmed, else the quote's). */
export function stayHasDeposit(r: Pick<Reservation, 'hotelApprovals' | 'negotiation'>, stay: Pick<Stay, 'id' | 'hotelId'>): boolean {
  const n = r.negotiation?.[stay.id]
  const approval = r.hotelApprovals?.[stay.id]
  const percent = (approval?.hotelId === stay.hotelId ? approval?.deposit : undefined) ?? n?.deposit ?? 0
  return percent > 0 || Boolean(n?.depositSchedule?.some((p) => p.percent > 0))
}

/**
 * A hotel without a deposit sends its proforma only once it has the final rooming list: it is not asked for one
 * before the agency gives it to us (the rooming list uploaded, or applied at every hotel).
 */
export function proformaWaitsForRooming(
  r: Pick<Reservation, 'hotelApprovals' | 'negotiation' | 'roomingList' | 'roomsFinal'>,
  stay: Pick<Stay, 'id' | 'hotelId'>,
): boolean {
  return !stayHasDeposit(r, stay) && !r.roomingList && !r.roomsFinal
}
