// Room changes handled hotel by hotel: request, answer, deadlines. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allHotelsAccepted, hotelStep, hotelTasks, isUrgentRoomChange, roomChangeKind, roomingMissing } from '@/lib/room-work'
import type { Reservation } from '@/lib/types'

const rec = (at: string) => ({ at, byId: 'u', byName: 'Yasmine', evidence: { name: 'mail.png', size: 1, path: 'evidence/m.png' } })
const base = {
  id: 'R1',
  groupName: 'KCT 0108 LM',
  status: 'in_progress',
  checkIn: '2027-01-08',
  checkOut: '2027-01-14',
  rooms: { single: 3, twin: 10, triple: 0 },
  roomChange: { status: 'open', requestedAt: '2026-12-22T10:00:00Z', requestedBy: 'agency', source: 'status', from: { single: 3, twin: 10, triple: 0 }, to: { single: 3, twin: 14, triple: 0 } },
} as unknown as Reservation
const groups = [{ key: 'h1', stays: [] }, { key: 'h2', stays: [] }]
const terms = { days: 21, policy: '21 días', at: '2026-12-22T15:00:00Z', byName: 'Yasmine' }

test('more rooms are asked the same working day; each hotel is chased a day after the request', () => {
  assert.equal(roomChangeKind(base), 'increase')
  const late = hotelTasks(base, groups, new Date('2026-12-22T19:00:00Z'))
  assert.deepEqual(late.map((x) => [x.step, x.overdue]), [['todo', true], ['todo', true]])
  const r = { ...base, roomWork: { changeAt: base.roomChange!.requestedAt, hotels: { h1: { requested: rec('2026-12-22T12:00:00Z') } } } } as Reservation
  const next = hotelTasks(r, groups, new Date('2026-12-23T11:00:00Z'))
  assert.deepEqual(next.map((x) => [x.step, x.overdue]), [['requested', false], ['todo', true]])
  assert.equal(hotelTasks(r, groups, new Date('2026-12-23T13:00:00Z'))[0].overdue, true)
})

test('a hotel counts once it answered yes; a refusal keeps the change open; a new change starts over', () => {
  const work = { h1: { requested: rec('2026-12-22T12:00:00Z'), reply: { result: 'accepted' as const, record: rec('2026-12-22T15:00:00Z'), release: terms } }, h2: { reply: { result: 'declined' as const, record: rec('2026-12-22T16:00:00Z'), release: terms } } }
  const r = { ...base, roomWork: { changeAt: base.roomChange!.requestedAt, hotels: work } } as Reservation
  assert.equal(hotelStep(r, 'h1'), 'accepted')
  assert.equal(hotelStep(r, 'h2'), 'declined')
  assert.equal(allHotelsAccepted(r, groups), false)
  const newer = { ...r, roomChange: { ...r.roomChange!, requestedAt: '2026-12-30T10:00:00Z' } } as Reservation
  assert.equal(hotelStep(newer, 'h1'), 'todo')
})

test('urgent within 30 days of departure; the rooming list is expected a week before', () => {
  assert.equal(isUrgentRoomChange(base, new Date('2026-12-23T00:00:00Z')), true)
  assert.equal(isUrgentRoomChange(base, new Date('2026-11-30T00:00:00Z')), false)
  assert.equal(roomingMissing(base, new Date('2027-01-02T00:00:00Z')), true)
  assert.equal(roomingMissing(base, new Date('2026-12-30T00:00:00Z')), false)
  assert.equal(roomingMissing({ ...base, roomingList: { name: 'r.xlsx', size: 1, path: 'x' } } as Reservation, new Date('2027-01-02T00:00:00Z')), false)
})
