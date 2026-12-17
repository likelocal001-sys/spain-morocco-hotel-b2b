// A group that needs a 5★ night somewhere on the trip: its hotels are never all secured below 5★. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gradeShortfalls, impossibleConditions, securingBreaks } from '@/lib/conditions'
import type { Hotel, Reservation } from '@/lib/types'

const hotel = (id: string, stars: number, parador = false) => ({ id, stars, parador }) as Hotel
const hotels = [hotel('h4', 4), hotel('h5', 5), hotel('p', 4, true)]
const hotelById = (id?: string) => hotels.find((h) => h.id === id)
const stay = (id: string, city: string, checkIn: string, checkOut: string, hotelId?: string) => ({ id, city, checkIn, checkOut, stars: 4, hotelId })
const group = (extra: Partial<Reservation> = {}): Reservation =>
  ({
    id: 'R',
    status: 'in_progress',
    stays: [stay('a', 'Madrid', '2027-01-08', '2027-01-10', 'h4'), stay('b', 'Sevilla', '2027-01-10', '2027-01-11', 'h4')],
    specialConditions: [{ id: 'c', kind: 'fiveStar', nights: 1, cities: [] }],
    negotiation: {},
    ...extra,
  }) as Reservation

test('conditions: the last open stay cannot be secured below 5★', () => {
  const r = group({ negotiation: { a: { steps: ['optionHeld'] } } })
  assert.deepEqual(impossibleConditions(r, hotelById), [])
  assert.equal(securingBreaks(r, hotelById, { b: 'h4' }).length, 1)
  assert.equal(securingBreaks(r, hotelById, { b: 'h5' }).length, 0)
  assert.equal(gradeShortfalls(r, hotelById)[0].short, 1)
})

test('conditions: while other stays are open, a 4★ block is fine', () => {
  assert.equal(securingBreaks(group(), hotelById, { a: 'h4' }).length, 0)
})

test('conditions: a secured 5★ night meets it; cities limit where it counts', () => {
  const met = group({ stays: [stay('a', 'Madrid', '2027-01-08', '2027-01-10', 'h5'), stay('b', 'Sevilla', '2027-01-10', '2027-01-11')], negotiation: { a: { steps: ['optionHeld'] } } })
  assert.deepEqual(gradeShortfalls(met, hotelById), [])
  assert.equal(securingBreaks(met, hotelById, { b: 'h4' }).length, 0)
  const sevillaOnly = group({ specialConditions: [{ id: 'c', kind: 'fiveStar', nights: 1, cities: ['Sevilla'] }] })
  assert.equal(securingBreaks(sevillaOnly, hotelById, { b: 'h4' }).length, 1)
  assert.equal(securingBreaks(sevillaOnly, hotelById, { a: 'h4' }).length, 0)
})

test('conditions: a confirmed booking counts every hotel as secured; Parador works the same', () => {
  assert.equal(impossibleConditions(group({ status: 'confirmed' }), hotelById).length, 1)
  const parador = group({ specialConditions: [{ id: 'c', kind: 'parador', nights: 1, cities: [] }], negotiation: { a: { steps: ['optionHeld'] } } })
  assert.equal(securingBreaks(parador, hotelById, { b: 'h4' }).length, 1)
  assert.equal(securingBreaks(parador, hotelById, { b: 'p' }).length, 0)
  // Other kinds are checked by the team, not by the hotel's grade.
  assert.equal(securingBreaks(group({ specialConditions: [{ id: 'c', kind: 'other', nights: 1, cities: [], note: 'x' }] }), hotelById, { b: 'h4' }).length, 0)
})
