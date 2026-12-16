// A booking's own quote from the hotel (rates of these dates, deposit, email). Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assignHotelPatch } from '@/lib/inquiries'
import { checkQuote, depositOf, stayTotal } from '@/lib/stay-quote'
import { approvalState } from '@/lib/hotel-approval'
import type { Hotel, Reservation } from '@/lib/types'

const rooms = { single: 1, twin: 10, triple: 0 }
const file = { name: 'cotizacion.png', size: 10, path: 'evidence/x.png' }

test('quote: every room type the group has, a deposit answer, the email and the check are required', () => {
  const codes = checkQuote({ rates: {} }, rooms, false, '2027-03-10', '2026-12-16').map((p) => p.code)
  assert.deepEqual(codes, ['rate', 'rate', 'deposit', 'evidence', 'confirmBy', 'confirm'])
  const ok = { rates: { single: 90, twin: 110 }, depositChoice: 'none' as const, evidence: file, confirmBy: '2027-01-15' }
  assert.deepEqual(checkQuote(ok, rooms, true, '2027-03-10', '2026-12-16'), [])
  // The date to confirm by is between today and the stay.
  assert.deepEqual(checkQuote({ ...ok, confirmBy: '2026-12-01' }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code), ['confirmByRange'])
  assert.deepEqual(checkQuote({ ...ok, confirmBy: '2027-03-11' }, rooms, true, '2027-03-10', '2026-12-16').map((p) => p.code), ['confirmByRange'])
})

test('quote: a room count typed as the price, and a deposit percent out of range, are refused', () => {
  const problems = checkQuote({ rates: { single: 90, twin: 10 }, depositChoice: 'yes', depositPercent: 130, evidence: file, confirmBy: '2027-01-15' }, rooms, true, '2027-03-10', '2026-12-16')
  assert.deepEqual(problems.map((p) => p.code), ['rateRange', 'depositPercent'])
  assert.equal(depositOf({ depositChoice: 'yes', depositPercent: 30 }), 30)
  assert.equal(depositOf({ depositChoice: 'none', depositPercent: 30 }), 0)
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
