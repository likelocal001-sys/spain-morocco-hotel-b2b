import { getStays, stayEstimateBreakdown } from './format'
import { staysInEUR } from './currency'
import type { Reservation, RoomChange, RoomCounts, RoomSource, RoomType, RoomVersion } from './types'

export const ROOM_ORDER: RoomType[] = ['twin', 'single', 'triple']
export const ROOM_SHORT: Record<RoomType, string> = { twin: 'T', single: 'S', triple: 'Tr' }

export function hasOpenRoomChange(r: Reservation) {
  return r.status !== 'cancelled' && r.roomChange?.status === 'open'
}

/** "T15 · S3" (only room types in use). */
export function formatRooms(rooms: RoomCounts) {
  const parts = ROOM_ORDER.filter((k) => rooms[k]).map((k) => `${ROOM_SHORT[k]}${rooms[k]}`)
  return parts.length ? parts.join(' · ') : '0'
}

export function roomDiff(from: RoomCounts, to: RoomCounts) {
  return ROOM_ORDER.map((k) => ({ type: k, from: from[k] ?? 0, to: to[k] ?? 0, delta: (to[k] ?? 0) - (from[k] ?? 0) })).filter(
    (d) => d.delta !== 0,
  )
}

/** Twins the hotels hold or have been asked for: what a reduction is measured against. */
export function twinsCommitted(r: Reservation) {
  return Math.max(r.rooms.twin ?? 0, r.roomChange?.status === 'open' ? r.roomChange.to.twin ?? 0 : 0)
}

/** The change set an upload produces for one booking (null when nothing changes). */
export function buildRoomUpdate(
  r: Reservation,
  next: { rooms: RoomCounts; pax?: number; tc?: number; source: RoomSource; fileName?: string },
  requestedBy: RoomChange['requestedBy'],
): Partial<Reservation> {
  const at = new Date().toISOString()
  const version: RoomVersion = { at, source: next.source, rooms: next.rooms, pax: next.pax, tc: next.tc, fileName: next.fileName }
  const patch: Partial<Reservation> = {
    pax: next.pax ?? r.pax,
    tc: next.tc ?? r.tc,
    roomHistory: [...(r.roomHistory ?? []), version],
  }
  // The booking's rooms follow the latest document at once; each hotel is then asked for them (the open change),
  // and what a hotel not updated yet still holds is the change's `from`.
  const open = r.roomChange?.status === 'open' ? r.roomChange : undefined
  const held = open ? open.from : r.rooms
  const changed = roomDiff(r.rooms, next.rooms).length > 0
  if (!changed) return patch
  patch.rooms = next.rooms
  if (!roomDiff(held, next.rooms).length) {
    // Back to what the hotels already hold: nothing left to change.
    patch.roomChange = undefined
  } else {
    patch.roomChange = {
      status: 'open',
      requestedAt: at,
      requestedBy,
      source: next.source,
      fileName: next.fileName,
      from: held,
      to: next.rooms,
      pax: next.pax,
      tc: next.tc,
      // A new target needs every hotel updated again.
      hotelUpdated: {},
    }
  }
  return patch
}

/** Stay amounts and the agency total recomputed for the booking as it now stands (rooms, dates). */
export function repriceStays(next: Reservation): Pick<Reservation, 'negotiation' | 'finalAmount'> {
  const negotiation = { ...next.negotiation }
  for (const stay of getStays(next)) {
    const n = negotiation[stay.id]
    if (!n) continue
    const b = stayEstimateBreakdown(next, stay)
    // Re-price only stays whose every booked room type has a rate.
    if (!b.missing.length && b.total > 0) negotiation[stay.id] = { ...n, amount: b.total }
  }
  const stays = getStays(next)
  const amounts = stays.map((s) => negotiation[s.id]?.amount)
  // Stay amounts are in each hotel's currency; the agency total is in euros.
  const finalAmount =
    next.finalAmount != null && amounts.every((a) => a != null)
      ? staysInEUR(stays.map((s, i) => ({ amount: amounts[i] ?? 0, city: s.city })))
      : next.finalAmount
  return { negotiation, finalAmount }
}

/** Apply an open room change once the hotels are updated: new rooms, re-priced stays, history. */
export function applyRoomChange(r: Reservation): Partial<Reservation> {
  const change = r.roomChange!
  // Every hotel holds the new rooms now.
  const { negotiation, finalAmount } = repriceStays({ ...r, rooms: change.to, roomChange: undefined })
  return {
    rooms: change.to,
    negotiation,
    finalAmount,
    roomChange: undefined,
    roomHistory: [...(r.roomHistory ?? []), { at: new Date().toISOString(), source: 'applied', rooms: change.to, pax: change.pax, tc: change.tc }],
  }
}
