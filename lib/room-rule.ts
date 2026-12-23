// The rooms a group should hold by its latest head count or rooming list, and what each hotel holds now.
import { hasOpenRoomChange, roomDiff } from './room-change'
import { hotelStep } from './room-work'
import type { Reservation, RoomCounts, RoomVersion } from './types'

/** "3S / 13D / 1T": singles, doubles/twins, triples, as operations write them (room types not booked left out). */
export function roomsShort(rooms: RoomCounts) {
  const parts = [
    rooms.single ? `${rooms.single}S` : '',
    rooms.twin ? `${rooms.twin}D` : '',
    rooms.triple ? `${rooms.triple}T` : '',
  ].filter(Boolean)
  return parts.length ? parts.join(' / ') : '0'
}

/** What one hotel holds for the group: the new rooms once it accepted the open change, else the rooms booked. */
export function hotelHeldRooms(r: Reservation, hotelId: string): { held: RoomCounts; pending?: RoomCounts } {
  const c = r.roomChange
  if (!c || !hasOpenRoomChange(r)) return { held: r.rooms }
  return hotelStep(r, hotelId) === 'accepted' ? { held: c.to } : { held: c.from, pending: c.to }
}

const TARGETS: RoomVersion['source'][] = ['status', 'rooming', 'manual']

/**
 * The rooms the latest head count (status sheet), rooming list or change asks for, when the booking does not
 * hold them and no change is open: the change was closed without being applied. A change the manager closed
 * with a reason, or one applied later, is settled.
 */
export function ruleDrift(r: Reservation): { target: RoomCounts; version: RoomVersion } | undefined {
  if (r.status === 'cancelled' || hasOpenRoomChange(r)) return undefined
  const history = r.roomHistory ?? []
  for (let i = history.length - 1; i >= 0; i--) {
    const v = history[i]
    if (v.source === 'applied' || v.source === 'dismissed') return undefined
    if (!TARGETS.includes(v.source)) continue
    if (!roomDiff(r.rooms, v.rooms).length) return undefined
    // Rooms edited directly afterwards (before any hotel was contacted) are the group's rooms now.
    const editedLater = (r.revisions ?? []).some(
      (rev) => rev.at > v.at && rev.status !== 'pending' && rev.status !== 'rejected' && roomDiff(rev.before.rooms, rev.after.rooms).length > 0,
    )
    return editedLater ? undefined : { target: v.rooms, version: v }
  }
  return undefined
}
