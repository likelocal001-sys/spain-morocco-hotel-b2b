// Asking hotels about groups: a group is listed under the month it departs. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildInquiryEmail, byMonth, departureMonth } from '@/lib/inquiries'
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
