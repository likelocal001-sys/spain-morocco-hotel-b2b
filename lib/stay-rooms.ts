// The rooms a stay's hotel holds for the group. The booking's rooms follow the agency's latest document at once;
// a hotel not yet updated (no "accepted" answer to the open change) still holds what it held before, and its
// quote, invoice and finance figures are worked on those.
import { hotelStep } from './room-work'
import type { Reservation, RoomCounts, Stay } from './types'

export function stayRooms(r: Pick<Reservation, 'rooms' | 'roomChange' | 'roomWork' | 'status'>, stay: Pick<Stay, 'hotelId'>): RoomCounts {
  const c = r.roomChange
  if (!stay.hotelId || !c || c.status !== 'open' || r.status === 'cancelled') return r.rooms
  return hotelStep(r as Reservation, stay.hotelId) === 'accepted' ? c.to : c.from
}

/** The rooms still to be asked of this stay's hotel (the open change's), when it does not hold them yet. */
export function stayRoomsPending(r: Reservation, stay: Pick<Stay, 'hotelId'>): RoomCounts | undefined {
  const held = stayRooms(r, stay)
  return held === r.rooms || held === r.roomChange?.to ? undefined : r.roomChange?.to
}
