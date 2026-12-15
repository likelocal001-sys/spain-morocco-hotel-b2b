// How the group moves between cities (icons next to each city) and the order's SCHEDULE table. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseOrderGrid, readFlights, readSchedule, type Grid } from '@/lib/excel-order'
import { guessMode, stayLegs } from '@/lib/transport'
import type { Reservation, Stay } from '@/lib/types'

const stay = (id: string, city: string, checkIn: string, checkOut: string): Stay =>
  ({ id, city, checkIn, checkOut, stars: 4, requestTags: [] }) as unknown as Stay

const booking = (stays: Stay[], extra: Partial<Reservation> = {}) =>
  ({ id: 'r', stays, checkIn: stays[0].checkIn, checkOut: stays[stays.length - 1].checkOut, city: stays[0].city, ...extra }) as Reservation

test('transport: Tanger in or out is always ferry', () => {
  assert.equal(guessMode('Tarifa', 'Tanger', { sameDay: true }), 'ferry')
  assert.equal(guessMode('Sevilla', 'Tanger', { sameDay: true }), 'ferry')
  assert.equal(guessMode('Tanger', 'Chefchaouen', { sameDay: true }), 'ferry')
  assert.equal(guessMode('Tanger', 'Madrid', { sameDay: true }), 'ferry')
})

test('transport: Madrid ↔ Barcelona the same day is train, not otherwise', () => {
  assert.equal(guessMode('Madrid', 'Barcelona', { sameDay: true }), 'train')
  assert.equal(guessMode('Barcelona', 'Madrid', { sameDay: true }), 'train')
  assert.equal(guessMode('Barcelona', 'Madrid', { sameDay: false }), 'bus')
  // Via Zaragoza (overnight) both hops are by bus.
  assert.equal(guessMode('Madrid', 'Zaragoza', { sameDay: true }), 'bus')
  assert.equal(guessMode('Zaragoza', 'Barcelona', { sameDay: true }), 'bus')
})

test('transport: long hop is a domestic flight, the usual tour days are bus', () => {
  assert.equal(guessMode('Barcelona', 'Granada', { sameDay: true }), 'plane')
  assert.equal(guessMode('Sevilla', 'Barcelona', { sameDay: true }), 'plane')
  assert.equal(guessMode('Barcelona', 'Lisboa', { sameDay: true }), 'plane')
  for (const [a, b] of [
    ['Barcelona', 'Valencia'],
    ['Valencia', 'Granada'],
    ['Granada', 'Sevilla'],
    ['Sevilla', 'Lisboa'],
    ['Lisboa', 'Fatima'],
    ['Fatima', 'Madrid'],
    ['Madrid', 'Lisboa'],
    ['Fes', 'Marrakech'],
  ]) {
    assert.equal(guessMode(a, b, { sameDay: true }), 'bus', `${a} → ${b}`)
  }
})

test('transport: Spain ↔ Morocco without Tanger is ferry by road, plane when far', () => {
  assert.equal(guessMode('Sevilla', 'Chefchaouen', { sameDay: true }), 'ferry')
  assert.equal(guessMode('Marrakech', 'Madrid', { sameDay: true }), 'plane')
  assert.equal(guessMode('Barcelona', 'Casablanca', { sameDay: true }), 'plane')
})

test('transport: the schedule text wins over the guess (airport pair, train word)', () => {
  assert.equal(guessMode('Valencia', 'Sevilla', { sameDay: true, scheduleText: 'VLC/SVQ (국내선)' }), 'plane')
  assert.equal(guessMode('Granada', 'Sevilla', { sameDay: true, scheduleText: 'GRX - SVQ CS' }), 'bus')
  assert.equal(guessMode('Madrid', 'Sevilla', { sameDay: true, scheduleText: 'MAD - SVQ (AVE)' }), 'train')
  // Tanger stays ferry whatever the text says.
  assert.equal(guessMode('Tanger', 'Malaga', { sameDay: true, scheduleText: 'TNG/AGP' }), 'ferry')
})

test('transport: one leg per change of city; manual choice wins and is flagged', () => {
  const r = booking([
    stay('a', 'Madrid', '2026-10-01', '2026-10-03'),
    stay('b', 'Madrid', '2026-10-03', '2026-10-04'),
    stay('c', 'Barcelona', '2026-10-04', '2026-10-05'),
    stay('d', 'Granada', '2026-10-05', '2026-10-06'),
    stay('e', 'Tanger', '2026-10-06', '2026-10-07'),
  ])
  const legs = stayLegs(r)
  assert.deepEqual(Object.keys(legs), ['c', 'd', 'e'])
  assert.equal(legs.c.mode, 'train')
  assert.equal(legs.d.mode, 'plane')
  assert.equal(legs.e.mode, 'ferry')
  const changed = stayLegs({ ...r, legModes: { d: 'bus' } })
  assert.equal(changed.d.mode, 'bus')
  assert.equal(changed.d.manual, true)
  assert.equal(changed.c.manual, false)
})

// Rows as in the TON order sheets (merged cells repeat their value).
const d = (iso: string) => new Date(`${iso}T00:00:00Z`)
const sheet: Grid = [
  ['FROM :', 'TON / 담당', 'TON / 담당', null, null, null, null, null],
  ['REF', '100257', '100257', '- 스포 9일', '- 스포 9일', null, null, null],
  ['항공 스케줄', d('2026-10-02'), d('2026-10-02'), d('2026-10-02'), 'ICN / BCN', 'TW 407', '11:05 / 19:00', null],
  ['항공 스케줄', d('2026-10-04'), d('2026-10-04'), d('2026-10-04'), 'BCN / ICN', 'TW 408', '21:00 / 16:25+1', null],
  ['SCHEDULE', '하기와 같이 진행 부탁드립니다.', '하기와 같이 진행 부탁드립니다.', null, null, null, null, null],
  ['SCHEDULE', 'DAY 1', d('2026-10-02'), d('2026-10-02'), 'ICN/BCN IN', null, null, '11:05 / 19:00'],
  ['SCHEDULE', 'DAY 2', d('2026-10-03'), d('2026-10-03'), 'BCN - GRX CS(알함브라 궁전)', 'BCN - GRX CS(알함브라 궁전)', null, null],
  ['SCHEDULE', 'DAY 3', d('2026-10-04'), d('2026-10-04'), 'GRX - SVQ &OUT - BCN/ICN', null, null, '21:00 / 16:25+1'],
  ['HOTEL', 'DATE', 'DATE', 'DATE', 'CITY', 'HOTEL', 'HOTEL', 'HOTEL'],
  ['HOTEL', d('2026-10-02'), d('2026-10-02'), d('2026-10-02'), 'BCN', '4 STAR HOTEL', '4 STAR HOTEL', '4 STAR HOTEL'],
  ['HOTEL', d('2026-10-03'), d('2026-10-03'), d('2026-10-03'), 'GRX', '4 STAR HOTEL', '4 STAR HOTEL', '4 STAR HOTEL'],
]

test('order sheet: SCHEDULE days, red marks and flights are read', () => {
  const days = readSchedule(sheet, 2026, { '6:4': ['알함브라 궁전'] })
  assert.deepEqual(days, [
    { day: 1, date: '2026-10-02', route: 'ICN/BCN IN', time: '11:05 / 19:00' },
    { day: 2, date: '2026-10-03', route: 'BCN - GRX CS(알함브라 궁전)', marks: ['알함브라 궁전'] },
    { day: 3, date: '2026-10-04', route: 'GRX - SVQ &OUT - BCN/ICN', time: '21:00 / 16:25+1' },
  ])
  assert.deepEqual(readFlights(sheet, 2026), [
    { date: '2026-10-02', route: 'ICN / BCN', flight: 'TW 407', time: '11:05 / 19:00' },
    { date: '2026-10-04', route: 'BCN / ICN', flight: 'TW 408', time: '21:00 / 16:25+1' },
  ])
  const order = parseOrderGrid(sheet, '1002')
  assert.equal(order.schedule.length, 3)
  assert.equal(order.flights.length, 2)
  assert.deepEqual(
    order.stays.map((s) => s.city),
    ['Barcelona', 'Granada'],
  )
})

test('order sheet: no SCHEDULE table → empty schedule, booking still parsed', () => {
  const plain = sheet.filter((row) => row[0] !== 'SCHEDULE' && row[0] !== '항공 스케줄')
  const order = parseOrderGrid(plain, 'x')
  assert.deepEqual(order.schedule, [])
  assert.deepEqual(order.flights, [])
  assert.equal(order.stays.length, 2)
})
