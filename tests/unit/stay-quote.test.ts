// A booking's own quote from the hotel (rates of these dates, deposit, email). Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assignHotelPatch } from '@/lib/inquiries'
import { checkQuote, depositOf, stayTotal } from '@/lib/stay-quote'
import type { Hotel, Reservation } from '@/lib/types'

const rooms = { single: 1, twin: 10, triple: 0 }
const file = { name: 'cotizacion.png', size: 10, path: 'evidence/x.png' }

test('quote: every room type the group has, a deposit answer, the email and the check are required', () => {
  const codes = checkQuote({ rates: {} }, rooms, false).map((p) => p.code)
  assert.deepEqual(codes, ['rate', 'rate', 'deposit', 'evidence', 'confirm'])
  assert.deepEqual(checkQuote({ rates: { single: 90, twin: 110 }, depositChoice: 'none', evidence: file }, rooms, true), [])
})

test('quote: a room count typed as the price, and a deposit percent out of range, are refused', () => {
  const problems = checkQuote({ rates: { single: 90, twin: 10 }, depositChoice: 'yes', depositPercent: 130, evidence: file }, rooms, true)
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
