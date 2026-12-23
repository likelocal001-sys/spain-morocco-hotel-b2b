import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hotelHeldRooms, roomsShort, ruleDrift } from '@/lib/room-rule'
import type { Reservation } from '@/lib/types'

const at = '2026-12-23T11:52:10.631Z'
// TON 0115 93 EKF: 20 guests → 12 twins by the rule, the change was closed, the booking still holds 15.
const base = {
  id: 'SPM-2612-144',
  status: 'in_progress',
  rooms: { single: 3, twin: 15, triple: 0 },
  roomHistory: [{ at, source: 'status', pax: 20, rooms: { single: 3, twin: 12, triple: 0 } }],
} as unknown as Reservation

test('rooms written as operations do', () => {
  assert.equal(roomsShort({ single: 3, twin: 13, triple: 1 }), '3S / 13D / 1T')
  assert.equal(roomsShort({ single: 3, twin: 15, triple: 0 }), '3S / 15D')
})

test('a change closed without being applied leaves the booking off the rule', () => {
  assert.deepEqual(ruleDrift(base)?.target, { single: 3, twin: 12, triple: 0 })
  // Applied, dismissed with a reason, or open: nothing to flag.
  const applied = { ...base, rooms: { single: 3, twin: 12, triple: 0 } } as Reservation
  assert.equal(ruleDrift(applied), undefined)
  const dismissed = { ...base, roomHistory: [...base.roomHistory!, { at, source: 'dismissed', rooms: { single: 3, twin: 12, triple: 0 }, note: 'hotel ok' }] } as Reservation
  assert.equal(ruleDrift(dismissed), undefined)
  const open = { ...base, roomChange: { status: 'open', requestedAt: at, requestedBy: 'ops', source: 'status', from: base.rooms, to: { single: 3, twin: 12, triple: 0 } } } as Reservation
  assert.equal(ruleDrift(open), undefined)
})

test('each hotel holds the new rooms only once it accepted the change', () => {
  const to = { single: 3, twin: 12, triple: 0 }
  const r = {
    ...base,
    roomChange: { status: 'open', requestedAt: at, requestedBy: 'ops', source: 'status', from: base.rooms, to },
    roomWork: { changeAt: at, hotels: { a: { reply: { result: 'accepted', at, byName: 'x' } }, b: { requested: { at, byId: 'x', byName: 'x' } } } },
  } as unknown as Reservation
  assert.deepEqual(hotelHeldRooms(r, 'a'), { held: to })
  assert.deepEqual(hotelHeldRooms(r, 'b'), { held: base.rooms, pending: to })
  assert.deepEqual(hotelHeldRooms(base, 'a'), { held: base.rooms })
})
