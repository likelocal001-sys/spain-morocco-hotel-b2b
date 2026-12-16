// What the agency sees of each stay's hotel, and its approval of it. While a hotel is only being
// negotiated the agency sees "(negotiating)", never the name; once booked (block secured, or the whole
// booking confirmed) it sees the name, the category and the single/twin rates, and approves them.
import { getStays, isBlockSecured } from './format'
import type { Hotel, Reservation, Stay } from './types'

/** The hotel is booked for this stay: the agency may see which one it is. */
export const hotelBooked = (r: Reservation, stay: Pick<Stay, 'id' | 'hotelId'>) =>
  Boolean(stay.hotelId) && (r.status === 'confirmed' || isBlockSecured(r, stay.id))

/** Single and twin rate of the stay: as negotiated, else the hotel's own rates. */
export function stayRates(r: Reservation, stay: Pick<Stay, 'id'>, hotel?: Pick<Hotel, 'rates'>) {
  const n = r.negotiation?.[stay.id]
  return {
    single: n?.rates?.single ?? n?.rate ?? hotel?.rates?.single,
    twin: n?.rates?.twin ?? n?.rate ?? hotel?.rates?.twin,
  }
}

export type ApprovalState = 'negotiating' | 'unassigned' | 'pending' | 'approved'

/** The agency's approval counts only for the hotel and rates it was given for. */
export function approvalState(r: Reservation, stay: Stay, hotel?: Hotel): ApprovalState {
  if (!stay.hotelId) return 'unassigned'
  if (!hotelBooked(r, stay)) return 'negotiating'
  const a = r.hotelApprovals?.[stay.id]
  const rates = stayRates(r, stay, hotel)
  const n = r.negotiation?.[stay.id]
  // The deposit and the hotel's email are part of what was approved once the booking has its own quote.
  const quoteSame = !n?.quote || ((a?.deposit ?? 0) === (n.deposit ?? 0) && a?.quotePath === n.quote.evidence?.path)
  return a && a.hotelId === stay.hotelId && a.single === rates.single && a.twin === rates.twin && quoteSame ? 'approved' : 'pending'
}

/** Booked hotels still waiting for the agency's approval. */
export function staysToApprove(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  if (r.status === 'cancelled') return []
  return getStays(r).filter((s) => approvalState(r, s, hotelById(s.hotelId)) === 'pending')
}

/** Every stay has a booked hotel and the agency approved them all. */
export function allApproved(r: Reservation, hotelById: (id?: string) => Hotel | undefined) {
  const stays = getStays(r)
  return stays.length > 0 && stays.every((s) => approvalState(r, s, hotelById(s.hotelId)) === 'approved')
}
