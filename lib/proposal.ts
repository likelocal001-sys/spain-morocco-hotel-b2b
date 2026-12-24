import { daysUntil, getStays, snapshotOf } from './format'
import { hasOpenRoomChange, repriceStays } from './room-change'
import type {
  CheckRecord,
  Hotel,
  ProposedBooking,
  Reservation,
  Revision,
  RoomCounts,
  Stay,
  StayNegotiation,
} from './types'

/** Changes this close to check-in are urgent and must be reconfirmed with each hotel. */
export const URGENT_CHANGE_DAYS = 7

const PROPOSAL_KEYS = [
  'groupName',
  'checkIn',
  'checkOut',
  'city',
  'hotelId',
  'preferredStars',
  'stays',
  'breakfast',
  'roomingList',
  'requestTags',
  'requests',
  'specialConditions',
] as const satisfies readonly (keyof ProposedBooking)[]

export function pickProposal(input: Partial<Reservation>): ProposedBooking {
  const out: Partial<ProposedBooking> = {}
  for (const key of PROPOSAL_KEYS) (out as Record<string, unknown>)[key] = input[key]
  return out as ProposedBooking
}

/** A booking the hotels already know about: agency edits wait for operations to approve them. */
export function needsApproval(r: Reservation) {
  return r.status === 'in_progress' || r.status === 'confirmed'
}

export function pendingProposal(r: Reservation): Revision | undefined {
  return r.revisions?.find((rev) => rev.status === 'pending')
}

export function hasPendingProposal(r: Reservation) {
  return r.status !== 'cancelled' && Boolean(pendingProposal(r))
}

/** The agency's last request, when operations turned it down (shown until the agency edits again). */
export function lastRejectedProposal(r: Reservation): Revision | undefined {
  const last = r.revisions?.at(-1)
  return last?.status === 'rejected' ? last : undefined
}

/** The booking as the agency should see it in the edit form: its pending request and room change included. */
export function editableView(r: Reservation): Reservation {
  const pending = pendingProposal(r)
  return { ...r, ...(pending?.proposal ?? {}), rooms: r.roomChange?.status === 'open' ? r.roomChange.to : r.rooms }
}

export function sameRooms(a: RoomCounts, b: RoomCounts) {
  return a.single === b.single && a.twin === b.twin && a.triple === b.triple
}

/** Anything from the agency that operations still has to carry out with the hotels. */
export function hasOpenChange(r: Reservation) {
  if (r.status === 'cancelled') return false
  return (
    hasOpenRoomChange(r) ||
    r.cancelRequest?.status === 'open' ||
    (r.revisions ?? []).some((rev) => !rev.seen)
  )
}

/** Days to check-in when an open change falls inside the urgent window, otherwise null. */
export function urgentChangeDays(r: Reservation, today = new Date()): number | null {
  if (!hasOpenChange(r)) return null
  const days = daysUntil(r.checkIn, today)
  return days <= URGENT_CHANGE_DAYS ? days : null
}

const stayKey = (s: Stay) =>
  JSON.stringify([s.city, s.checkIn, s.checkOut, s.stars, s.hotelId ?? null, [...(s.requestTags ?? [])].sort(), s.requestNote ?? ''])

/** Ids of stays that were added, removed, or changed in a way the hotel has to know about. */
export function changedStayIds(before: Reservation, after: Reservation) {
  const a = new Map(getStays(before).map((s) => [s.id, stayKey(s)]))
  const b = new Map(getStays(after).map((s) => [s.id, stayKey(s)]))
  const ids = new Set<string>()
  for (const [id, key] of a) if (b.get(id) !== key) ids.add(id)
  for (const id of b.keys()) if (!a.has(id)) ids.add(id)
  return ids
}

/** Changes that concern every hotel on the trip, not one stay. */
function tripWideChange(before: Reservation, after: Reservation) {
  const a = snapshotOf(before)
  const b = snapshotOf(after)
  return (
    a.groupName !== b.groupName ||
    a.breakfast !== b.breakfast ||
    a.requests !== b.requests ||
    (a.roomingList?.name ?? '') !== (b.roomingList?.name ?? '') ||
    JSON.stringify(a.specialConditions ?? []) !== JSON.stringify(b.specialConditions ?? [])
  )
}

export interface AffectedHotel {
  key: string
  hotel: Hotel
  /** Stays at this hotel as the agency wants them (or as they were, for a hotel being dropped). */
  stays: Stay[]
  /** The hotel no longer appears in the requested booking: it has to release the block. */
  dropped: boolean
}

/** Hotels that have to confirm a requested change before operations may approve it. */
export function affectedHotels(r: Reservation, rev: Revision, hotelById: (id?: string) => Hotel | undefined) {
  const after = { ...r, ...rev.proposal } as Reservation
  const all = tripWideChange(r, after)
  const changed = changedStayIds(r, after)
  const groups = new Map<string, AffectedHotel>()
  const add = (stay: Stay, dropped: boolean) => {
    const hotel = hotelById(stay.hotelId)
    if (!hotel) return
    const g = groups.get(hotel.id)
    if (g) {
      if (!dropped) {
        g.stays = g.dropped ? [stay] : [...g.stays, stay]
        g.dropped = false
      }
    } else groups.set(hotel.id, { key: hotel.id, hotel, stays: [stay], dropped })
  }
  for (const s of getStays(after)) if (all || changed.has(s.id)) add(s, false)
  for (const s of getStays(r)) if (all || changed.has(s.id)) add(s, true)
  return [...groups.values()]
}

/**
 * Stays whose block no longer holds after the change: a new stay, or one moved to another hotel.
 * Those must be secured again; other changed stays keep their block with the hotel's new confirmation.
 */
export function staysToResecure(r: Reservation, rev: Revision) {
  const after = { ...r, ...rev.proposal } as Reservation
  const changed = changedStayIds(r, after)
  const beforeHotel = new Map(getStays(r).map((s) => [s.id, s.hotelId]))
  return getStays(after).filter(
    (s) => changed.has(s.id) && r.negotiation?.[s.id]?.steps.includes('optionHeld') && (!s.hotelId || beforeHotel.get(s.id) !== s.hotelId),
  )
}

/** The reservation patch that applies an approved request. */
export function approveProposal(r: Reservation, rev: Revision, by: { id: string; name: string }): Partial<Reservation> {
  const after = { ...r, ...rev.proposal } as Reservation
  const changed = changedStayIds(r, after)
  const resecure = new Set(staysToResecure(r, rev).map((s) => s.id))
  const proofs = rev.hotelConfirmed ?? {}
  const negotiation: Record<string, StayNegotiation> = { ...r.negotiation }
  for (const stay of getStays(after)) {
    const n = negotiation[stay.id]
    if (!n || !changed.has(stay.id)) continue
    // The hotel's invoice was for the old details: a new one is needed.
    const checks = { ...n.checks }
    // Kept as an earlier invoice: finance sees every proforma the hotel sent.
    const old = n.steps.includes('invoiceReceived') ? checks.invoiceReceived : undefined
    delete checks.invoiceReceived
    const steps = n.steps.filter((x) => x !== 'invoiceReceived')
    const invoiceHistory = old ? [...(n.invoiceHistory ?? []), old] : n.invoiceHistory
    if (resecure.has(stay.id)) {
      delete checks.optionHeld
      negotiation[stay.id] = { ...n, steps: steps.filter((x) => x !== 'optionHeld'), checks, invoiceHistory }
    } else if (stay.hotelId && proofs[stay.hotelId]?.evidence && n.steps.includes('optionHeld')) {
      // Same hotel, new details: the hotel's confirmation of the change is now the block's proof.
      negotiation[stay.id] = { ...n, steps, checks: { ...checks, optionHeld: proofs[stay.hotelId] as CheckRecord }, invoiceHistory }
    } else {
      negotiation[stay.id] = { ...n, steps, checks, invoiceHistory }
    }
  }
  const priced = repriceStays({ ...after, negotiation })
  const now = new Date().toISOString()
  return {
    ...rev.proposal,
    ...priced,
    // A confirmed booking with a block to secure again goes back to the team's work list.
    ...(resecure.size && r.status === 'confirmed' ? { status: 'in_progress' as const } : {}),
    revisions: (r.revisions ?? []).map((x) =>
      x.id === rev.id ? { ...x, status: 'approved' as const, seen: true, decidedAt: now, decidedBy: by.name } : x,
    ),
  }
}

export function rejectProposal(r: Reservation, rev: Revision, by: { name: string }, reason: string): Partial<Reservation> {
  const now = new Date().toISOString()
  return {
    revisions: (r.revisions ?? []).map((x) =>
      x.id === rev.id
        ? { ...x, status: 'rejected' as const, seen: true, decidedAt: now, decidedBy: by.name, rejectReason: reason.trim() || undefined }
        : x,
    ),
  }
}
