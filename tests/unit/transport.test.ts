// How the group moves between cities (icons next to each city) and the order's SCHEDULE table. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBookingSheet, parseOrderGrid, readFlights, readSchedule, worksheetGrid, type Grid } from '@/lib/excel-order'
import { stayLegs } from '@/lib/transport'
import type { Reservation, Stay } from '@/lib/types'

const stay = (id: string, city: string, checkIn: string, checkOut: string): Stay =>
  ({ id, city, checkIn, checkOut, stars: 4, requestTags: [] }) as unknown as Stay

const booking = (stays: Stay[], extra: Partial<Reservation> = {}) =>
  ({ id: 'r', stays, checkIn: stays[0].checkIn, checkOut: stays[stays.length - 1].checkOut, city: stays[0].city, ...extra }) as Reservation

const trip = () => [
  stay('a', 'Madrid', '2026-10-01', '2026-10-03'),
  stay('b', 'Madrid', '2026-10-03', '2026-10-04'),
  stay('c', 'Barcelona', '2026-10-04', '2026-10-05'),
  stay('d', 'Granada', '2026-10-05', '2026-10-06'),
  stay('e', 'Tanger', '2026-10-06', '2026-10-07'),
]

test('transport: no guessing — with nothing saying train, ferry or flight the move is by bus', () => {
  const legs = stayLegs(booking(trip()))
  assert.deepEqual(Object.keys(legs), ['c', 'd', 'e'])
  for (const id of ['c', 'd', 'e']) {
    assert.equal(legs[id].mode, 'bus', id)
    assert.equal(legs[id].source, 'default', id)
  }
})

test('transport: the order schedule decides first (airport pair, train / ferry word, else coach)', () => {
  const r = booking(trip(), {
    schedule: [
      { day: 4, date: '2026-10-04', route: 'MAD - BCN (AVE)' },
      { day: 5, date: '2026-10-05', route: 'BCN/GRX (국내선)' },
      { day: 6, date: '2026-10-06', route: 'GRX - TNG' },
    ],
    urlLegModes: { c: 'plane', d: 'bus', e: 'ferry' },
  })
  const legs = stayLegs(r)
  assert.equal(legs.c.mode, 'train')
  assert.equal(legs.d.mode, 'plane')
  assert.equal(legs.e.mode, 'bus')
  assert.equal(legs.c.source, 'order')
})

test('transport: the product page fills the days the order does not cover', () => {
  const r = booking(trip(), { schedule: [{ day: 4, date: '2026-10-04', route: 'MAD - BCN' }], urlLegModes: { c: 'train', d: 'plane' } })
  const legs = stayLegs(r)
  assert.equal(legs.c.mode, 'bus')
  assert.equal(legs.c.source, 'order')
  assert.equal(legs.d.mode, 'plane')
  assert.equal(legs.d.source, 'url')
  assert.equal(legs.e.mode, 'bus')
  assert.equal(legs.e.source, 'default')
})

test('transport: a choice made by hand wins and is flagged', () => {
  const r = booking(trip(), { urlLegModes: { d: 'plane' } })
  const changed = stayLegs({ ...r, legModes: { d: 'bus' } })
  assert.equal(changed.d.mode, 'bus')
  assert.equal(changed.d.manual, true)
  assert.equal(changed.d.source, 'manual')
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

// "NEW BOOKING SHEET" orders (노랑풍선 KCT): HOTEL RQST lines "08/09 | JAN(1NT) | FAT" and TOUR SKD lines.
test('booking sheet: nights, grade, schedule and flights are read; January nights after a December date', () => {
  const sheet: Grid = [
    ['T O. ', 'TON', null, null, null, null, 'DATE : ', d('2026-12-03'), null, null, null],
    ['FROM. ', '담당 드림', null, null, null, null, null, null, null, null, null],
    ['NEW BOOKING SHEET', null, null, null, null, null, null, null, null, null, null],
    ['REF', 'KCT01087325노랑-스포특급1박10일KE(LIS-MAD)', null, null, null, null, null, null, null, null, null],
    ['1. PAX              ', null, ': 25PAX, 12TWN+1SGL', null, null, null, null, null, null, null, null],
    ['2. SEL DEP DATE ', null, d('2027-01-08'), d('2027-01-08'), null, null, null, null, null, null, null],
    ['3. CNDN.         ', null, ": DELUXE & FIRST CLASS WZ AM B'FAST", null, null, null, null, null, null, null, null],
    ['4. INCL.', null, '1>E/FEE : 성가족, 세비야대성당', null, null, null, null, null, null, null, null],
    ['6. REMARK', null, null, null, null, null, null, null, null, null, null],
    ['1> 일정URL: http://ybt.gl/abc', null, null, null, null, null, null, null, null, null, null],
    ['2> 전 일정 1급(4성)+특급호텔(5성급) 1박 포함입니다.', null, null, null, null, null, null, null, null, null, null],
    ['7. HOTEL RQST : 08NTS 10DYS. 12TWN+1SGL', null, null, null, null, null, null, null, null, null, null],
    ['08/09', 'JAN(1NT)', 'FAT', null, null, null, null, null, null, null, null],
    ['09/11', 'JAN(2NT)', 'SVQ', null, null, null, null, null, null, null, null],
    ['11/12', 'JAN(1NT)', 'BCN', null, null, null, null, null, null, null, null],
    ['8. ROOMING LIST : 25PAX', null, null, null, null, null, null, null, null, null, null],
    ['9. TOUR SKD (03NTS)', null, null, null, null, null, null, null, null, null, '1일차 메모'],
    [d('2027-01-08'), 'Fri', 'ICN/LIS-FAT', null, null, null, 'KE921(ARR.1945)', null, null, null, '메모'],
    [d('2027-01-09'), 'Sat', 'FAT(CS)-SVQ(CS)', null, null, null, null, null, '[L:L/D:L]', null, null],
    [d('2027-01-11'), 'Mon', 'SVQ-RON(CS)-GRX(CS)/BCN', null, null, null, 'VY', null, '[L:K/D:L]', null, null],
    [d('2027-01-12'), 'Tue', 'BCN(CS)/ICN', null, null, null, 'KE914(ARR.2125)', null, '[L:L]', null, '피크닉 2회'],
    ['*감사합니다*', null, null, null, null, null, null, null, null, null, null],
  ]
  // The usual reader falls back to this format.
  const o = parseOrderGrid(sheet, '수배서')
  assert.deepEqual(o.stays, parseBookingSheet(sheet, '수배서')!.stays)
  assert.equal(o.groupName, 'KCT01087325')
  assert.equal(o.title, 'http://ybt.gl/abc')
  assert.deepEqual(
    o.stays.map((s) => [s.city, s.checkIn, s.checkOut, s.stars]),
    [
      ['Fatima', '2027-01-08', '2027-01-09', 4],
      ['Sevilla', '2027-01-09', '2027-01-11', 4],
      ['Barcelona', '2027-01-11', '2027-01-12', 4],
    ],
  )
  assert.equal(o.nights.length, 4)
  assert.deepEqual(o.conditions.map((c) => [c.kind, c.nights]), [['fiveStar', 1]])
  assert.ok(!o.hotelText.includes('성가족'))
  assert.deepEqual(o.warnings, [])
  assert.deepEqual(o.area.rows.map((r) => r.rowNumber), [12, 13, 14, 15])
  assert.deepEqual(o.schedule.map((s) => [s.day, s.date, s.route, s.time]), [
    [1, '2027-01-08', 'ICN/LIS-FAT (KE921)', 'ARR 19:45'],
    [2, '2027-01-09', 'FAT(CS)-SVQ(CS)', undefined],
    [3, '2027-01-11', 'SVQ-RON(CS)-GRX(CS)/BCN (VY)', undefined],
    [4, '2027-01-12', 'BCN(CS)/ICN (KE914)', 'ARR 21:25'],
  ])
  assert.deepEqual(o.flights, [
    { date: '2027-01-08', route: 'ICN / LIS', flight: 'KE921', time: ' / 19:45' },
    { date: '2027-01-11', route: 'GRX / BCN', flight: 'VY' },
    { date: '2027-01-12', route: 'BCN / ICN', flight: 'KE914', time: ' / 21:25' },
  ])
  // Sevilla → Barcelona flies in from Granada at the end of the day; Fatima → Sevilla is by coach.
  const stays = o.stays.map((s, i) => stay(`s${i}`, s.city, s.checkIn, s.checkOut))
  const legs = stayLegs(booking(stays, { schedule: o.schedule }))
  assert.equal(legs.s1.mode, 'bus')
  assert.equal(legs.s2.mode, 'plane')
})

test('order sheet: "N일차" schedule and formula dates (=B10, =B10+7, shared =C22+1) are read', () => {
  // exceljs reads a cached string in a date-formatted formula cell ("02월 07일") as an Invalid Date.
  const bad = new Date(NaN)
  const cells: Record<string, { value: unknown; formula?: string }> = {
    A1: { value: 'SCHEDULE' },
    B1: { value: '1일차' },
    C1: { value: { formula: 'B3', result: bad }, formula: 'B3' },
    D1: { value: 'ICN/LIS' },
    B2: { value: '2일차' },
    C2: { value: { sharedFormula: 'C1', result: bad }, formula: 'C1+1' },
    D2: { value: 'LIS - OPO CS' },
    A3: { value: '출발' },
    B3: { value: new Date('2027-01-31T00:00:00Z') },
    A4: { value: '도착' },
    B4: { value: { formula: 'B3+7', result: bad }, formula: 'B3+7' },
    C4: { value: { formula: 'SUM(A1:A3)', result: bad }, formula: 'SUM(A1:A3)' },
  }
  const ws = {
    rowCount: 4,
    columnCount: 4,
    getCell(r: number | string, c?: number) {
      const ref = typeof r === 'string' ? r : `${'ABCD'[c! - 1]}${r}`
      return { isMerged: false, ...(cells[ref] ?? { value: null }) }
    },
  }
  const { grid } = worksheetGrid(ws)
  assert.equal((grid[0][2] as Date).toISOString().slice(0, 10), '2027-01-31')
  assert.equal((grid[1][2] as Date).toISOString().slice(0, 10), '2027-02-01')
  assert.equal((grid[3][1] as Date).toISOString().slice(0, 10), '2027-02-07')
  assert.equal(grid[3][2], null)
  assert.deepEqual(readSchedule(grid, 2027), [
    { day: 1, date: '2027-01-31', route: 'ICN/LIS' },
    { day: 2, date: '2027-02-01', route: 'LIS - OPO CS' },
  ])
})

test('order sheet: the head count on the order asks for twins by the rule', async () => {
  const { readPax } = await import('@/lib/excel-order')
  const { orderRooms } = await import('@/lib/pax-files')
  assert.equal(readPax([['1. PAX              ', null, ': 25PAX, 12TWN+1SGL']]), 25)
  assert.equal(readPax([['인원 : 34명']]), 34)
  assert.equal(readPax([['가이드 1명'], ['KE921']]), undefined)
  // Over the standard block: guests ÷ 2 rounded up + 2 spare.
  assert.deepEqual(orderRooms(34), { single: 3, twin: 19, triple: 0 })
  // 29 guests already need 17 twins; 25 fit the standard 15.
  assert.equal(orderRooms(29).twin, 17)
  assert.equal(orderRooms(25).twin, 15)
  assert.deepEqual(orderRooms(undefined), { single: 3, twin: 15, triple: 0 })
})
