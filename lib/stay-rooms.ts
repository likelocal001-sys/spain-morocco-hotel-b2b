// The rooms every figure of a stay is worked on: the booking's rooms, which follow the agency's latest document at
// once. A hotel that has not accepted the open change yet still holds what it held before: that is shown as a
// warning (its change email is on its owner's task list), never used for the amounts.
import { hotelStep } from './room-work'
import type { Reservation, RoomCounts, Stay } from './types'

export function stayRooms(r: Pick<Reservation, 'rooms'>, _stay?: Pick<Stay, 'hotelId'>): RoomCounts {
  return r.rooms
}

/** What this stay's hotel still holds while it has not accepted the open change (undefined once it holds the rooms). */
export function stayRoomsHeld(r: Reservation, stay: Pick<Stay, 'hotelId'>): RoomCounts | undefined {
  const c = r.roomChange
  if (!stay.hotelId || !c || c.status !== 'open' || r.status === 'cancelled') return undefined
  return hotelStep(r, stay.hotelId) === 'accepted' ? undefined : c.from
}
