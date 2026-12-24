// Hotel credit: same rules as public.ledger_credit. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hotelBalances, paymentPlan, type LedgerEntry } from '@/lib/ledger'

let next = 1
const row = (patch: Partial<LedgerEntry>): LedgerEntry => ({
  id: next++,
  agencyId: 'ag',
  hotelId: 'h1',
  hotelName: 'Hotel Uno',
  reservationId: 'R1',
  stayId: 's1',
  groupName: 'G',
  checkIn: '2027-01-10',
  city: 'Madrid',
  kind: 'payment',
  amount: 0,
  creditUsed: 0,
  status: 'confirmed',
  files: [],
  agreementFiles: [],
  note: null,
  createdByName: null,
  createdAt: '2026-12-01T00:00:00Z',
  decidedByName: null,
  decidedAt: null,
  decideNote: null,
  paidOn: null,
  emailStatus: null,
  emailTo: null,
  emailedAt: null,
  ...patch,
})

test('a deposit is not credit until the hotel bills the stay; then the rest is credit', () => {
  const deposit = row({ kind: 'payment', amount: 5000 })
  let [b] = hotelBalances([deposit])
  assert.equal(b.credit, 0)
  assert.equal(b.prepaid, 5000)
  // The hotel's bill passed on by operations: nothing until the agency confirms it.
  const bill = row({ kind: 'charge', amount: 4200, status: 'pending' })
  ;[b] = hotelBalances([deposit, bill])
  assert.equal(b.credit, 0)
  assert.equal(b.stays[0].pendingCharges, 1)
  ;[b] = hotelBalances([deposit, { ...bill, status: 'confirmed' }])
  assert.equal(b.credit, 800)
  assert.equal(b.prepaid, 0)
  assert.equal(b.due, 0)
})

test('the next stay: the bill less the credit is what to transfer', () => {
  const a = [row({ kind: 'payment', amount: 5000 }), row({ kind: 'charge', amount: 4200 })]
  const billB = row({ kind: 'charge', amount: 3000, reservationId: 'R2', stayId: 's9' })
  let [b] = hotelBalances([...a, billB])
  assert.equal(b.credit, 800)
  assert.equal(b.due, 3000)
  const plan = paymentPlan(b, 'R2', 's9')
  assert.deepEqual(plan, { credit: 800, due: 3000, maxCredit: 800, toPay: 2200 })
  // Paid 2,200 with 800 of credit: nothing owed, no credit left.
  ;[b] = hotelBalances([...a, billB, row({ kind: 'payment', amount: 2200, creditUsed: 800, reservationId: 'R2', stayId: 's9' })])
  assert.equal(b.credit, 0)
  assert.equal(b.due, 0)
})

test('credit used on a deposit, then the bill', () => {
  const a = [row({ kind: 'payment', amount: 5000 }), row({ kind: 'charge', amount: 4200 })]
  const deposit = row({ kind: 'payment', amount: 200, creditUsed: 800, reservationId: 'R2', stayId: 's9' })
  let [b] = hotelBalances([...a, deposit])
  assert.equal(b.credit, 0)
  assert.equal(paymentPlan(b, 'R2', 's9').maxCredit, 0)
  ;[b] = hotelBalances([...a, deposit, row({ kind: 'charge', amount: 3000, reservationId: 'R2', stayId: 's9' })])
  assert.equal(b.due, 2000)
  assert.equal(b.credit, 0)
})

test('voided and disputed rows count for nothing; an admin adjustment moves the credit', () => {
  const rows = [
    row({ kind: 'payment', amount: 1000, status: 'void' }),
    row({ kind: 'charge', amount: 500, status: 'disputed' }),
    row({ kind: 'adjust', amount: 250, reservationId: null, stayId: null }),
  ]
  const [b] = hotelBalances(rows)
  assert.equal(b.credit, 250)
  assert.equal(b.prepaid, 0)
})

test('each hotel has its own balance', () => {
  const balances = hotelBalances([
    row({ kind: 'payment', amount: 100 }),
    row({ kind: 'charge', amount: 50 }),
    row({ hotelId: 'h2', kind: 'payment', amount: 70 }),
  ])
  assert.deepEqual(
    balances.map((b) => [b.hotelId, b.credit, b.prepaid]),
    [
      ['h1', 50, 0],
      ['h2', 0, 70],
    ],
  )
})
