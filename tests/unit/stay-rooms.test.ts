import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRoomUpdate } from '@/lib/room-change'
import { stayRooms, stayRoomsPending } from '@/lib/stay-rooms'
import type { Reservation } from '@/lib/types'

const base = {
  id: 'R1',
  status: 'in_progress',
  rooms: { single: 3, twin: 10, triple: 0 },
  stays: [
    { id: 's1', city: 'Madrid', checkIn: '2027-01-08', checkOut: '2027-01-09', stars: 4, hotelId: 'h-a' },
    { id: 's2', city: 'Sevilla', checkIn: '2027-01-09', checkOut: '2027-01-10', stars: 4, hotelId: 'h-b' },
  ],
} as unknown as Reservation

test('the latest agency document sets the rooms at once; each hotel keeps what it holds until it accepts', () => {
  const up = buildRoomUpdate(base, { rooms: { single: 3, twin: 14, triple: 0 }, pax: 24, source: 'status' }, 'agency')
  assert.deepEqual(up.rooms, { single: 3, twin: 14, triple: 0 })
  assert.deepEqual(up.roomChange?.from, { single: 3, twin: 10, triple: 0 })
  const r = { ...base, ...up } as Reservation
  // Nobody answered yet: both hotels still hold 10 twins.
  assert.equal(stayRooms(r, r.stays![0]).twin, 10)
  assert.equal(stayRoomsPending(r, r.stays![0])?.twin, 14)
  // Hotel A accepted: its bill is on 14, hotel B's still on 10.
  const accepted = {
    ...r,
    roomWork: { changeAt: r.roomChange!.requestedAt, hotels: { 'h-a': { reply: { result: 'accepted' } } } },
  } as unknown as Reservation
  assert.equal(stayRooms(accepted, accepted.stays![0]).twin, 14)
  assert.equal(stayRoomsPending(accepted, accepted.stays![0]), undefined)
  assert.equal(stayRooms(accepted, accepted.stays![1]).twin, 10)

  // A newer sheet: still measured from what the hotels hold (10), the booking follows the newest (16).
  const again = buildRoomUpdate(r, { rooms: { single: 3, twin: 16, triple: 0 }, pax: 28, source: 'status' }, 'agency')
  assert.deepEqual(again.rooms, { single: 3, twin: 16, triple: 0 })
  assert.deepEqual(again.roomChange?.from, { single: 3, twin: 10, triple: 0 })
  // Back to what the hotels hold: nothing left to change.
  const back = buildRoomUpdate(r, { rooms: { single: 3, twin: 10, triple: 0 }, source: 'status' }, 'agency')
  assert.deepEqual(back.rooms, { single: 3, twin: 10, triple: 0 })
  assert.equal(back.roomChange, undefined)
  assert.ok('roomChange' in back)
})
