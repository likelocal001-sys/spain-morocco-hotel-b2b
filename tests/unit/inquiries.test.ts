// Asking hotels about groups: a group is listed under the month it departs. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildInquiryEmail, buildReleaseEmail, byMonth, departureMonth, nightRuns, runNightsToFollow } from '@/lib/inquiries'
import type { Hotel, Reservation, Stay } from '@/lib/types'

const stay = (id: string, city: string, checkIn: string, checkOut: string): Stay => ({ id, city, checkIn, checkOut, stars: 4, requestTags: [] })
const lisbonTwice = {
  id: 'r1',
  groupName: 'TON 0131 37 LB9',
  checkIn: '2027-01-31',
  checkOut: '2027-02-10',
  breakfast: true,
  rooms: { single: 1, twin: 10, triple: 0 },
  stays: [
    stay('a', 'Lisboa', '2027-01-31', '2027-02-01'),
    stay('b', 'Porto', '2027-02-01', '2027-02-02'),
    stay('c', 'Lisboa', '2027-02-02', '2027-02-03'),
  ],
} as unknown as Reservation
const february = {
  id: 'r2',
  groupName: 'TON 0205 01 TW',
  checkIn: '2027-02-05',
  checkOut: '2027-02-06',
  breakfast: true,
  rooms: { single: 0, twin: 5, triple: 0 },
  stays: [stay('d', 'Lisboa', '2027-02-05', '2027-02-06')],
} as unknown as Reservation

test('inquiries: a stay in February of a group departing in January is January', () => {
  assert.equal(departureMonth(lisbonTwice, lisbonTwice.stays![2]), '2027-01')
  const items = [
    { r: february, stay: february.stays![0] },
    { r: lisbonTwice, stay: lisbonTwice.stays![2] },
    { r: lisbonTwice, stay: lisbonTwice.stays![0] },
  ]
  const months = byMonth(items)
  assert.deepEqual(months.map((m) => m.month), ['2027-01', '2027-02'])
  assert.deepEqual(months[0].items.map((i) => i.stay.id), ['a', 'c'])
})

test('inquiries: both Lisbon nights of one group are in the email', () => {
  const hotel = { id: 'h', nameEs: 'Hotel Lisboa', city: 'Lisboa', stars: 4 } as Hotel
  const { subject, body } = buildInquiryEmail(hotel, [
    { r: lisbonTwice, stay: lisbonTwice.stays![0] },
    { r: lisbonTwice, stay: lisbonTwice.stays![2] },
  ])
  assert.match(subject, /TON 0131 37 LB9$/)
  assert.match(body, /IN: 31[^\n]*OUT: 01/)
  assert.match(body, /IN: 02[^\n]*OUT: 03/)
  assert.equal(body.match(/=== /g)?.length, 1)
  assert.match(body, /siguiente grupo \(2 estancias\)/)
})

const barcelonaTwice = {
  id: 'r3',
  groupName: 'KCT 0125 LM',
  checkIn: '2027-01-29',
  checkOut: '2027-02-02',
  breakfast: true,
  rooms: { single: 3, twin: 15, triple: 0 },
  stays: [
    stay('x1', 'Barcelona', '2027-01-29', '2027-01-30'),
    stay('x2', 'Barcelona', '2027-01-30', '2027-01-31'),
    stay('x3', 'Madrid', '2027-01-31', '2027-02-01'),
    stay('x4', 'Madrid', '2027-02-01', '2027-02-02'),
  ],
} as unknown as Reservation

test('inquiries: consecutive nights of a group in one city are one run', () => {
  const items = barcelonaTwice.stays!.map((s) => ({ r: barcelonaTwice, stay: s }))
  const runs = nightRuns([items[1], items[3], items[0], items[2]])
  assert.deepEqual(runs.map((x) => [x.stay.city, x.stay.checkIn, x.stay.checkOut, x.stays.length]), [
    ['Barcelona', '2027-01-29', '2027-01-31', 2],
    ['Madrid', '2027-01-31', '2027-02-02', 2],
  ])
  // Lisbon, Porto, Lisbon: the two Lisbon nights are not consecutive.
  assert.equal(nightRuns(lisbonTwice.stays!.filter((s) => s.city === 'Lisboa').map((s) => ({ r: lisbonTwice, stay: s }))).length, 2)
})

test('inquiries: a two-night stay is asked in one line and the hotel may answer for some nights', () => {
  const hotel = { id: 'h', nameEs: 'Hotel BCN', city: 'Barcelona', stars: 4 } as Hotel
  const items = barcelonaTwice.stays!.slice(0, 2).map((s) => ({ r: barcelonaTwice, stay: s }))
  const { body } = buildInquiryEmail(hotel, items)
  assert.equal(body.match(/^1\. /gm)?.length, 1)
  assert.doesNotMatch(body, /^2\. /m)
  assert.match(body, /IN: 29[^\n]*OUT: 31[^\n]*\(2 NOCHES\)/)
  assert.match(body, /solo tienen disponibilidad algunas de ellas/)
  assert.doesNotMatch(body, /estancias/)
  const release = buildReleaseEmail(hotel, items).body
  assert.equal(release.match(/^- KCT 0125 LM/gm)?.length, 1)
  assert.match(release, /IN: 29[^\n]*OUT: 31/)
})

test('inquiries: a hotel chosen for one night takes the nights in a row without a hotel, not another city or hotel', () => {
  const placed = (hotels: (string | undefined)[], secured: string[] = []) =>
    ({
      ...barcelonaTwice,
      stays: barcelonaTwice.stays!.map((s, i) => ({ ...s, hotelId: hotels[i] })),
      negotiation: Object.fromEntries(secured.map((id) => [id, { steps: ['optionHeld'] }])),
    }) as unknown as Reservation
  assert.deepEqual(runNightsToFollow(placed([]), 'x1'), ['x2'])
  assert.deepEqual(runNightsToFollow(placed([]), 'x2'), ['x1'])
  assert.deepEqual(runNightsToFollow(placed([]), 'x3'), ['x4'])
  // The second night has another hotel: it stays.
  assert.deepEqual(runNightsToFollow(placed([undefined, 'h2']), 'x1'), [])
  // Both nights had the old hotel (no block): both move; a secured one does not.
  assert.deepEqual(runNightsToFollow(placed(['old', 'old']), 'x1', 'old'), ['x2'])
  assert.deepEqual(runNightsToFollow(placed(['old', 'old'], ['x2']), 'x1', 'old'), [])
})
