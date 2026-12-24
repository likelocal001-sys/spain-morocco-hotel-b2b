// A booking's own quote from the hotel (rates of these dates, deposit, email). Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assignHotelPatch } from '@/lib/inquiries'
import { checkQuote, depositOf, depositScheduleOf, stayTotal } from '@/lib/stay-quote'
import { approvalState, confirmedHotelsTotal, hotelBill } from '@/lib/hotel-approval'
import type { Hotel, Reservation } from '@/lib/types'

const rooms = { single: 1, twin: 10, triple: 0 }
const file = { name: 'cotizacion.png', size: 10, path: 'evidence/x.png' }
const terms = { releaseDays: 21, cancelPolicy: '21 días antes sin gastos' }

test('quote: every room type the group has, a deposit answer, the email and the check are required', () => {
  const codes = checkQuote({ rates: {} }, rooms, false, '2027-03-10', '2026-12-16').map((p) => p.code)
  assert.deepEqual(codes, ['rate', 'rate', 'vat', 'board', 'foc', 'cityTax', 'deposit', 'evidence', 'confirmBy', 'releaseDays', 'cancelPolicy', 'confirm'])
  const ok = { rates: { single: 90, twin: 110 }, vatIncluded: true, board: 'bb' as const, focNone: true, cityTaxNone: true, depositChoice: 'none' as const, evidence: file, confirmBy: '2027-01-15', ...terms }
  // The release days and cancellation terms of the email are typed every time.
  assert.deepEqual(checkQuote({ ...ok, releaseDays: 1.5, cancelPolicy: ' ' }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code), ['releaseDays', 'cancelPolicy'])
  assert.deepEqual(checkQuote(ok, rooms, true, '2027-03-10', '2026-12-16'), [])
  // FOC and city tax as this email says: a rule needs both numbers, a tax its amount (or "in the rates").
  const priced = (more: object) => checkQuote({ ...ok, focNone: undefined, cityTaxNone: undefined, ...more }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code)
  assert.deepEqual(priced({ foc: { every: 20, free: 0 }, cityTax: { amount: 0 } }), ['foc', 'cityTax'])
  assert.deepEqual(priced({ foc: { every: 20, free: 1, basis: 'persons' }, cityTax: { amount: 2.45 } }), [])
  assert.deepEqual(priced({ focNone: true, cityTax: { amount: 0, included: true } }), [])
  // The date to confirm by is between today and the stay.
  assert.deepEqual(checkQuote({ ...ok, confirmBy: '2026-12-01' }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code), ['confirmByRange'])
  assert.deepEqual(checkQuote({ ...ok, confirmBy: '2027-03-11' }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code), ['confirmByRange'])
})

test('quote: a room count typed as the price, and a deposit percent out of range, are refused', () => {
  const problems = checkQuote({ rates: { single: 90, twin: 10 }, vatIncluded: true, board: 'bb' as const, focNone: true, cityTaxNone: true, depositChoice: 'yes', depositParts: [{ percent: 130 }], evidence: file, confirmBy: '2027-01-15', ...terms }, rooms, true, '2027-03-10', '2026-12-16')
  assert.deepEqual(problems.map((p) => p.code), ['rateRange', 'depositPercent', 'depositDue'])
  const dep = { rates: { single: 90, twin: 100 }, vatIncluded: true, board: 'bb' as const, focNone: true, cityTaxNone: true, depositChoice: 'yes' as const, evidence: file, confirmBy: '2027-01-15', ...terms }
  const codes = (parts: { percent?: number; due?: string }[]) => checkQuote({ ...dep, depositParts: parts }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code)
  assert.deepEqual(codes([{ percent: 30, due: '2027-03-11' }]), ['depositDueRange'])
  assert.deepEqual(codes([{ percent: 30, due: '2027-01-20' }]), [])
  // Paid in two or three times: each payment needs its % and date, and they add up to 100% at most.
  assert.deepEqual(codes([{ percent: 30, due: '2027-01-20' }, { percent: 20 }]), ['depositDue'])
  assert.deepEqual(codes([{ percent: 60, due: '2027-01-20' }, { percent: 50, due: '2027-02-20' }]), ['depositSum'])
  const three = { ...dep, depositParts: [{ percent: 20, due: '2027-02-01' }, { percent: 30, due: '2027-01-10' }, { percent: 50, due: '2027-03-01' }] }
  assert.deepEqual(checkQuote(three, rooms, true, '2027-03-10', '2026-12-16'), [])
  assert.equal(depositOf(three), 100)
  assert.deepEqual(depositScheduleOf(three)?.map((p) => p.due), ['2027-01-10', '2027-02-01', '2027-03-01'])
  assert.equal(depositOf({ depositChoice: 'none', depositParts: [{ percent: 30 }] }), 0)
  assert.equal(depositScheduleOf({ depositChoice: 'none', depositParts: [{ percent: 30, due: '2027-01-01' }] }), undefined)
  assert.equal(stayTotal({ single: 90, twin: 110 }, rooms, 2), (90 + 1100) * 2)
})

test('quote: changing the hotel drops the other hotel\'s quote', () => {
  const hotels: Record<string, Hotel> = {
    a: { id: 'a', nameEs: 'A', city: 'Madrid', stars: 4, rates: { single: 80, twin: 100 } } as Hotel,
    b: { id: 'b', nameEs: 'B', city: 'Madrid', stars: 4, rates: { single: 70, twin: 90 } } as Hotel,
  }
  const r = {
    id: 'r',
    rooms,
    stays: [{ id: 's', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'a', requestTags: [] }],
    negotiation: { s: { steps: [], rates: { single: 120, twin: 150 }, deposit: 30, quote: { at: 'x', byId: 'u', byName: 'U', evidence: file } } },
  } as unknown as Reservation
  const patch = assignHotelPatch(r, 's', 'b', (id) => (id ? hotels[id] : undefined))
  const n = patch.negotiation!.s
  assert.equal(n.quote, undefined)
  assert.equal(n.deposit, undefined)
  assert.deepEqual(n.rates, { single: 70, twin: 90 })
})

test('approval: the agency confirms a booked hotel with its quote, or turns it down; a new quote asks again', () => {
  const stay = { id: 's', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'a', requestTags: [] }
  const base = { id: 'r', status: 'in_progress', rooms, stays: [stay] } as unknown as Reservation
  const quote = { at: 'x', byId: 'u', byName: 'U', evidence: file }
  const withNeg = (n: object, extra: object = {}) => ({ ...base, negotiation: { s: { steps: ['optionHeld'], ...n } }, ...extra }) as unknown as Reservation
  assert.equal(approvalState({ ...base, negotiation: { s: { steps: [] } } } as unknown as Reservation, stay), 'negotiating')
  assert.equal(approvalState(withNeg({ rates: { single: 90, twin: 110 } }), stay), 'noQuote')
  const quoted = { rates: { single: 90, twin: 110 }, deposit: 30, quote }
  assert.equal(approvalState(withNeg(quoted), stay), 'pending')
  const approval = { hotelId: 'a', single: 90, twin: 110, deposit: 30, quotePath: file.path, at: 'y' }
  assert.equal(approvalState(withNeg(quoted, { hotelApprovals: { s: approval } }), stay), 'approved')
  assert.equal(approvalState(withNeg({ ...quoted, deposit: 50 }, { hotelApprovals: { s: approval } }), stay), 'pending')
  const no = { hotelId: 'a', quotePath: file.path, note: 'lejos', at: 'z' }
  assert.equal(approvalState(withNeg(quoted, { hotelRejections: { s: no } }), stay), 'rejected')
  // A new email from the hotel (a new quote) is asked again.
  assert.equal(approvalState(withNeg({ ...quoted, quote: { ...quote, evidence: { ...file, path: 'evidence/y.png' } } }, { hotelRejections: { s: no } }), stay), 'pending')
})

test('confirmed total: only the hotels the agency confirmed, rooms × confirmed rate × nights', () => {
  const file2 = { ...file, path: 'evidence/z.png' }
  const quote = { at: 'x', byId: 'u', byName: 'U', evidence: file }
  const stays = [
    { id: 's1', city: 'Madrid', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'a', requestTags: [] },
    { id: 's2', city: 'Sevilla', checkIn: '2027-03-12', checkOut: '2027-03-13', stars: 4, hotelId: 'b', requestTags: [] },
    { id: 's3', city: 'Granada', checkIn: '2027-03-13', checkOut: '2027-03-14', stars: 4, hotelId: 'c', requestTags: [] },
  ]
  const neg = (single: number, twin: number) => ({ steps: ['optionHeld'], rates: { single, twin }, deposit: 0, quote })
  const r = {
    id: 'r',
    status: 'in_progress',
    rooms,
    stays,
    negotiation: { s1: neg(90, 110), s2: neg(80, 100), s3: { ...neg(70, 90), quote: { ...quote, evidence: file2 } } },
    hotelApprovals: {
      s1: { hotelId: 'a', single: 90, twin: 110, deposit: 0, quotePath: file.path, at: 'y' },
      s2: { hotelId: 'b', single: 80, twin: 100, deposit: 0, quotePath: file.path, at: 'y' },
      // Confirmed an older quote: waiting again, not counted.
      s3: { hotelId: 'c', single: 70, twin: 90, deposit: 0, quotePath: file.path, at: 'y' },
    },
  } as unknown as Reservation
  const sum = confirmedHotelsTotal(r, () => undefined)
  assert.deepEqual(sum, { total: (90 + 1100) * 2 + (80 + 1000), mad: 0, confirmed: 2, stays: 3, unpriced: 0 })
  // Triple rooms without a triple rate: confirmed, but the amount is not known.
  const withTriple = { ...r, rooms: { ...rooms, triple: 2 } } as Reservation
  assert.deepEqual(confirmedHotelsTotal(withTriple, () => undefined), { total: 0, mad: 0, confirmed: 2, stays: 3, unpriced: 2 })
  assert.equal(confirmedHotelsTotal(withTriple, () => ({ rates: { triple: 130 } }) as unknown as Hotel).total, (90 + 1100 + 260) * 2 + (80 + 1000 + 260))
})

test('hotel bill: each stay at the hotel, rooms × rate × nights per room type, and the total', () => {
  const hotel = { id: 'a', nameEs: 'A', city: 'Madrid', stars: 4, rates: { single: 80, twin: 100 } } as Hotel
  const r = {
    id: 'r',
    rooms: { single: 3, twin: 10, triple: 1 },
    stays: [
      { id: 's1', city: 'Madrid', checkIn: '2027-01-14', checkOut: '2027-01-15', stars: 4, hotelId: 'a', requestTags: [] },
      { id: 's2', city: 'Madrid', checkIn: '2027-01-15', checkOut: '2027-01-17', stars: 4, hotelId: 'a', requestTags: [] },
      { id: 's3', city: 'Toledo', checkIn: '2027-01-17', checkOut: '2027-01-18', stars: 4, hotelId: 'b', requestTags: [] },
    ],
    negotiation: { s1: { steps: [], rates: { single: 85, twin: 105, triple: 130 } } },
  } as unknown as Reservation
  const bill = hotelBill(r, hotel)
  assert.deepEqual(bill.stays.map((s) => s.stay.id), ['s1', 's2'])
  assert.deepEqual(bill.stays[0].lines, [
    { type: 'single', rooms: 3, rate: 85, amount: 255 },
    { type: 'twin', rooms: 10, rate: 105, amount: 1050 },
    { type: 'triple', rooms: 1, rate: 130, amount: 130 },
  ])
  // The second stay has no quote of its own: the hotel's rates, no triple rate.
  assert.deepEqual(bill.stays[1].lines[2], { type: 'triple', rooms: 1, rate: undefined, amount: undefined })
  assert.equal(bill.stays[1].total, (240 + 1000) * 2)
  assert.equal(bill.total, 1435 + 2480)
  assert.equal(bill.complete, false)
  // The agency: only where the hotel is booked (step optionHeld).
  const held = { ...r, negotiation: { ...r.negotiation, s2: { steps: ['optionHeld'] } } } as unknown as Reservation
  assert.deepEqual(hotelBill(held, hotel, { bookedOnly: true }).stays.map((s) => s.stay.id), ['s2'])
})

test('a Moroccan hotel waits for the manager, not the agency; the agency copy says only whether it is confirmed', () => {
  const stay = { id: 's', city: 'Casablanca', checkIn: '2027-03-10', checkOut: '2027-03-12', stars: 4, hotelId: 'a', requestTags: [] }
  const quote = { at: 'x', byId: 'u', byName: 'U', evidence: file }
  const r = (extra: object) => ({ id: 'R', status: 'in_progress', rooms, stays: [stay], ...extra }) as unknown as Reservation
  const quoted = { s: { steps: ['optionHeld'], rates: { single: 700, twin: 900 }, deposit: 20, quote } }
  assert.equal(approvalState(r({ negotiation: quoted }), stay), 'internal')
  const ok = { hotelId: 'a', single: 700, twin: 900, deposit: 20, quotePath: file.path, internal: true, at: 'y' }
  assert.equal(approvalState(r({ negotiation: quoted, hotelApprovals: { s: ok } }), stay), 'approved')
  // The agency's copy (public.agency_view): steps only.
  const hidden = { s: { steps: ['optionHeld'], hidden: true } }
  assert.equal(approvalState(r({ negotiation: hidden }), stay), 'internal')
  const seen = r({ negotiation: hidden, hotelApprovals: { s: { hotelId: 'a', at: 'y', internal: true, hidden: true } } })
  assert.equal(approvalState(seen, stay), 'approved')
  // No price for the agency: confirmed, but nothing added to its hotel total.
  assert.deepEqual(confirmedHotelsTotal(seen, () => undefined), { total: 0, mad: 0, confirmed: 1, stays: 1, unpriced: 0 })
})
