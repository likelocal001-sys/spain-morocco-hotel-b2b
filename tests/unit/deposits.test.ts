// The deposits an agency has to pay: which stays, how much, by when, and what was paid. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { depositLines } from '@/lib/deposits'
import type { LedgerEntry } from '@/lib/ledger'
import type { Hotel, Reservation } from '@/lib/types'

const hotel = { id: 'h1', nameEs: 'Hotel Uno', city: 'Madrid', rates: { single: 70, twin: 90 } } as unknown as Hotel
const r = {
  id: 'R1',
  status: 'in_progress',
  agencyId: 'a',
  groupName: 'KCT 0108 LM',
  rooms: { single: 2, twin: 10, triple: 0 },
  stays: [
    { id: 's1', city: 'Madrid', checkIn: '2027-01-09', checkOut: '2027-01-11', stars: 4, hotelId: 'h1' },
    { id: 's2', city: 'Madrid', checkIn: '2027-01-11', checkOut: '2027-01-12', stars: 4, hotelId: 'h1' },
  ],
  negotiation: {
    s1: {
      steps: ['quoteRequested', 'quoteReceived', 'optionHeld', 'invoiceReceived'],
      deposit: 30,
      confirmBy: '2027-01-02',
      rates: { single: 80, twin: 100 },
      checks: { invoiceReceived: { at: 'x', byId: 'u', byName: 'U', evidence: { name: 'factura.pdf', size: 1, path: 'p/f.pdf' } } },
      quote: { at: 'x', byId: 'u', byName: 'U', evidence: { name: 'mail.png', size: 1, path: 'p/m.png' } },
    },
    s2: { steps: ['quoteRequested', 'quoteReceived', 'optionHeld'], deposit: 0 },
  },
  // The agency confirmed s1 at 50% and its own rates.
  hotelApprovals: { s1: { hotelId: 'h1', single: 75, twin: 95, deposit: 50, at: 'x' } },
} as unknown as Reservation
const booked = r.stays!.map((stay) => ({ reservation: r, stay, hotelId: 'h1', hotelName: 'Hotel Uno' }))
const pay = (amount: number, status: LedgerEntry['status'] = 'confirmed', paidOn = '2026-12-20') =>
  ({ id: amount, kind: 'payment', status, amount, creditUsed: 0, reservationId: 'R1', stayId: 's1', paidOn, createdAt: '2026-12-20T00:00:00Z' }) as LedgerEntry

test('deposits: only stays with a deposit, the % and rates the agency confirmed, the hotel dates and files', () => {
  const [line, ...rest] = depositLines(booked, [], (id) => (id === 'h1' ? hotel : undefined))
  assert.equal(rest.length, 0)
  assert.equal(line.percent, 50)
  // (2 × 75 + 10 × 95) × 2 nights = 2200; 50% = 1100.
  assert.equal(line.total, 2200)
  assert.equal(line.amount, 1100)
  assert.equal(line.deadline, '2027-01-02')
  assert.equal(line.deadlineKind, 'confirm')
  assert.equal(line.invoice[0].name, 'factura.pdf')
  assert.equal(line.quoteMail[0].name, 'mail.png')
  assert.equal(line.state, 'unpaid')
})

test('deposits: a date set by operations wins; transfers count, voided ones do not', () => {
  const set = { ...r, negotiation: { ...r.negotiation, s1: { ...r.negotiation!.s1, paymentLimit: '2026-12-28' } } } as Reservation
  const stays = set.stays!.map((stay) => ({ reservation: set, stay, hotelId: 'h1', hotelName: 'Hotel Uno' }))
  const lines = (entries: LedgerEntry[]) => depositLines(stays, entries, () => hotel)
  assert.equal(lines([])[0].deadline, '2026-12-28')
  assert.equal(lines([])[0].deadlineKind, 'payment')
  assert.equal(lines([pay(500, 'void')])[0].state, 'unpaid')
  assert.equal(lines([pay(500)])[0].state, 'partial')
  const done = lines([pay(500), pay(600, 'confirmed', '2026-12-22')])[0]
  assert.equal(done.state, 'paid')
  assert.equal(done.paid, 1100)
  assert.equal(done.lastPaidOn, '2026-12-22')
})

test('deposits: a cancelled booking owes nothing', () => {
  const gone = { ...r, status: 'cancelled' } as Reservation
  assert.equal(depositLines([{ reservation: gone, stay: gone.stays![0], hotelId: 'h1', hotelName: 'x' }], [], () => hotel).length, 0)
})
