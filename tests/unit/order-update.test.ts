// Uploading an order Excel again updates the booking already placed; the order sheet drawn as in Excel.
// Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import type { BookingFormState } from '@/components/client/booking-form'
import { findExistingBooking, groupRef, mergeOrderForm, orderChanges } from '@/components/client/order-update'
import { displayValue, sheetModel, themeColors } from '@/lib/sheet-render'
import type { Reservation, Stay } from '@/lib/types'

const booking = (id: string, groupName: string, checkIn: string, extra: Partial<Reservation> = {}) =>
  ({ id, groupName, checkIn, checkOut: checkIn, city: 'Barcelona', status: 'pending', rooms: { single: 3, twin: 15, triple: 0 }, ...extra }) as Reservation

test('group reference: order REF, status sheet and system names agree', () => {
  assert.deepEqual(groupRef('TON-100257'), { prefix: 'TON', mmdd: '1002', seq: '57' })
  assert.deepEqual(groupRef('TON1002 57'), { prefix: 'TON', mmdd: '1002', seq: '57' })
  assert.deepEqual(groupRef('TON 1002 57 TW'), { prefix: 'TON', mmdd: '1002', seq: '57' })
  assert.deepEqual(groupRef('TON 0306 05 KTW'), { prefix: 'TON', mmdd: '0306', seq: '5' })
  assert.deepEqual(groupRef('KCT 0108 LM'), { prefix: 'KCT', mmdd: '0108' })
  // NEW BOOKING SHEET REF: departure day then the agency's booking code.
  assert.deepEqual(groupRef('KCT01087325'), { prefix: 'KCT', mmdd: '0108' })
  assert.equal(groupRef('Grupo Pérez'), undefined)
})

test('existing booking: by name, then REF, then the only unnumbered one of that day', () => {
  const list = [
    booking('a', 'TON 1002 57 TW', '2026-10-02'),
    booking('b', 'TON 1002 13 KE', '2026-10-02'),
    booking('c', 'KCT 0108 LM', '2027-01-08'),
    booking('d', 'TON-100399', '2026-10-03'),
  ]
  assert.deepEqual(findExistingBooking('TON-100399', '2026-10-03', list), { id: 'd', how: 'name' })
  assert.deepEqual(findExistingBooking('TON-100257', '2026-10-02', list), { id: 'a', how: 'ref' })
  assert.deepEqual(findExistingBooking('KCT-0108', '2027-01-08', list), { id: 'c', how: 'date' })
  assert.deepEqual(findExistingBooking('KCT01087325', '2027-01-08', list), { id: 'c', how: 'date' })
  // A new departure number is a new group, not one of the same day.
  assert.equal(findExistingBooking('TON-100258', '2026-10-02', list), undefined)
  assert.equal(findExistingBooking('KCT-0108', '2027-01-20', list), undefined)
})

const draft = (id: string, city: string, checkIn: string, checkOut: string, extra: Partial<BookingFormState['stays'][number]> = {}) => ({
  id,
  city,
  checkIn,
  checkOut,
  stars: '4',
  hotelId: 'none',
  customCity: false,
  requestTags: [],
  requestNote: '',
  noteOpen: false,
  ...extra,
})

const form = (stays: BookingFormState['stays'], extra: Partial<BookingFormState> = {}): BookingFormState => ({
  groupName: 'X',
  stays,
  rooms: { single: 3, twin: 15, triple: 0 },
  breakfast: true,
  requests: '',
  productUrl: '',
  roomingList: undefined,
  specialConditions: [],
  ...extra,
})

test('merge: stays keep id, hotel and requests; dates and stars come from the sheet', () => {
  const existing = form(
    [
      draft('s1', 'Barcelona', '2026-10-02', '2026-10-03', { hotelId: 'h1', requestTags: ['lateArrival' as never] }),
      draft('s2', 'Valencia', '2026-10-03', '2026-10-04', { hotelId: 'h2' }),
      draft('s3', 'Granada', '2026-10-04', '2026-10-05', { hotelId: 'h3' }),
    ],
    { groupName: 'TON 1002 57 TW', rooms: { single: 2, twin: 12, triple: 1 }, requests: 'quiet', productUrl: 'https://x.test/p' },
  )
  const order = form(
    [
      draft('n1', 'Barcelona', '2026-10-02', '2026-10-04', { stars: '5' }),
      draft('n2', 'Granada', '2026-10-04', '2026-10-05'),
      draft('n3', 'Sevilla', '2026-10-05', '2026-10-06', { requestNote: 'PARADOR' }),
    ],
    { groupName: 'TON-100257', productUrl: '모두 스포 9일 TW' },
  )
  const merged = mergeOrderForm(existing, order)
  assert.equal(merged.groupName, 'TON 1002 57 TW')
  assert.deepEqual(merged.rooms, { single: 2, twin: 12, triple: 1 })
  assert.equal(merged.requests, 'quiet')
  assert.equal(merged.productUrl, 'https://x.test/p')
  assert.deepEqual(
    merged.stays.map((s) => [s.id, s.city, s.checkIn, s.checkOut, s.stars, s.hotelId]),
    [
      ['s1', 'Barcelona', '2026-10-02', '2026-10-04', '5', 'h1'],
      ['s3', 'Granada', '2026-10-04', '2026-10-05', '4', 'h3'],
      ['n3', 'Sevilla', '2026-10-05', '2026-10-06', '4', 'none'],
    ],
  )
  assert.deepEqual(merged.stays[0].requestTags, ['lateArrival'])

  const stay = (s: BookingFormState['stays'][number]): Stay => ({
    id: s.id,
    city: s.city,
    checkIn: s.checkIn,
    checkOut: s.checkOut,
    stars: Number(s.stars),
    hotelId: s.hotelId === 'none' ? undefined : s.hotelId,
    requestTags: s.requestTags,
    ...(s.requestNote ? { requestNote: s.requestNote } : {}),
  })
  const current = booking('a', 'TON 1002 57 TW', '2026-10-02', { stays: existing.stays.map(stay), productUrl: 'https://x.test/p' })
  const changes = orderChanges(current, { stays: merged.stays.map(stay), productUrl: merged.productUrl } as never, {
    schedule: [{ day: 1, route: 'ICN/BCN IN' }],
    flights: [],
  })
  assert.deepEqual(
    changes.map((c) => c.kind),
    ['stayDates', 'stayStars', 'stayAdded', 'stayRemoved', 'schedule', 'file'],
  )
  assert.deepEqual(changes.find((c) => c.kind === 'stayRemoved'), {
    kind: 'stayRemoved',
    city: 'Valencia',
    checkIn: '2026-10-03',
    checkOut: '2026-10-04',
    hadHotel: true,
  })

  // The same sheet again on a booking that has it: nothing to do.
  const same = { ...current, stays: merged.stays.map(stay), schedule: [{ day: 1, route: 'ICN/BCN IN' }], orderFile: { name: 'a.xlsx', size: 1 } } as Reservation
  assert.deepEqual(orderChanges(same, { stays: merged.stays.map(stay), productUrl: merged.productUrl } as never, { schedule: same.schedule!, flights: [] }), [])
})

test('order sheet drawing: merges, hidden rows, colours, number formats and borders', async () => {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('1002')
  ws.getColumn(1).width = 10
  ws.getColumn(2).width = 20
  ws.getColumn(3).hidden = true
  ws.getCell('A1').value = '100257'
  ws.getCell('A1').numFmt = '"TON" @'
  ws.getCell('A1').font = { bold: true, size: 16, color: { theme: 1 } }
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { theme: 0, tint: -0.05 } as never }
  ws.mergeCells('A1:B1')
  ws.getCell('A2').value = new Date(Date.UTC(2026, 9, 2))
  ws.getCell('A2').numFmt = 'mm"월" dd"일"'
  ws.getCell('A2').border = { right: { style: 'thin' } }
  ws.getCell('B2').value = { richText: [{ text: 'VLC - GRX CS(' }, { text: '알함브라 궁전', font: { bold: true, color: { argb: 'FFFF0000' } } }, { text: ')' }] }
  ws.getRow(3).hidden = true
  ws.getCell('A3').value = 'hidden'
  ws.getCell('A4').value = 1234.5
  ws.getCell('A4').numFmt = '#,##0.00'
  ws.getCell('C4').value = 'hidden column'

  const model = sheetModel(ws)
  assert.deepEqual(model.columns, [75, 145])
  assert.equal(model.rows.length, 3)
  const [first, second, third] = model.rows
  assert.equal(first.cells.length, 1)
  assert.equal(first.cells[0].colSpan, 2)
  assert.equal(first.cells[0].runs[0].text, 'TON 100257')
  assert.equal(first.cells[0].style.fontWeight, 700)
  assert.equal(first.cells[0].style.backgroundColor, '#F2F2F2')
  assert.equal(second.cells[0].runs[0].text, '10월 02일')
  // The shared edge is drawn on both sides of it.
  assert.equal(second.cells[0].style.borderRight, '1px solid #000000')
  assert.equal(second.cells[1].style.borderLeft, '1px solid #000000')
  assert.deepEqual(second.cells[1].runs.map((r) => [r.text, r.style.color ?? null]), [
    ['VLC - GRX CS(', null],
    ['알함브라 궁전', '#FF0000'],
    [')', null],
  ])
  assert.equal(third.cells[0].runs[0].text, '1,234.50')
  assert.equal(third.cells[0].style.textAlign, 'right')

  assert.equal(displayValue(new Date(Date.UTC(2026, 5, 17)), '[$-F800]dddd, mmmm dd, yyyy'), 'Wednesday, June 17, 2026')
  assert.equal(displayValue(new Date(Date.UTC(2026, 9, 2)), 'm/d(ddd)'), '10/2(Fri)')
  assert.equal(themeColors('<a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="111111"/></a:dk1></a:clrScheme>')[1], '111111')
})

test('re-upload: a 2-night stay of the sheet keeps the booking\'s split into nights, each with its hotel', () => {
  const existing = form([
    draft('s1', 'Sevilla', '2027-01-11', '2027-01-12', { hotelId: 'h1' }),
    draft('m1', 'Madrid', '2027-01-14', '2027-01-15', { hotelId: 'h2' }),
    draft('m2', 'Madrid', '2027-01-15', '2027-01-16', { hotelId: 'h3' }),
  ])
  const sheet = form([draft('n1', 'Sevilla', '2027-01-11', '2027-01-12'), draft('n2', 'Madrid', '2027-01-14', '2027-01-16')])
  const merged = mergeOrderForm(existing, sheet)
  assert.deepEqual(merged.stays.map((s) => [s.id, s.checkIn, s.checkOut, s.hotelId]), [
    ['s1', '2027-01-11', '2027-01-12', 'h1'],
    ['m1', '2027-01-14', '2027-01-15', 'h2'],
    ['m2', '2027-01-15', '2027-01-16', 'h3'],
  ])
  // A sheet that moves the nights is still a change.
  const moved = mergeOrderForm(existing, form([draft('n1', 'Sevilla', '2027-01-11', '2027-01-12'), draft('n2', 'Madrid', '2027-01-14', '2027-01-17')]))
  assert.equal(moved.stays.length, 2)
})
