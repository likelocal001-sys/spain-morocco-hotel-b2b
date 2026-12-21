// Manager's figures: hotels secured per staff member and day, and monthly progress. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lastDays, monthlyProgress, officeDay, percent, securedByStaff } from '@/lib/performance'
import type { Reservation } from '@/lib/types'

const held = (byId: string, byName: string, at: string) => ({ steps: ['quoteRequested', 'optionHeld'], checks: { optionHeld: { at, byId, byName } } })
const stay = (id: string, checkIn: string, hotelId?: string) => ({ id, city: 'Madrid', checkIn, checkOut: checkIn, stars: 4, hotelId })

const reservations = [
  {
    id: 'A', groupName: 'TON A', status: 'in_progress',
    stays: [stay('a1', '2027-01-10', 'h1'), stay('a2', '2027-01-12', 'h2'), stay('a3', '2027-02-01')],
    negotiation: { a1: held('u1', 'Said', '2026-12-20T23:30:00Z'), a2: held('u2', 'Yasmine', '2026-12-21T09:00:00Z') },
    hotelApprovals: { a1: { hotelId: 'h1', single: undefined, twin: undefined, at: 'x' } },
  },
  {
    // Cancelled bookings count nowhere.
    id: 'B', groupName: 'TON B', status: 'cancelled',
    stays: [stay('b1', '2027-01-10', 'h1')],
    negotiation: { b1: held('u1', 'Said', '2026-12-21T09:00:00Z') },
  },
  {
    // A block released later: the record may stay, the step is gone.
    id: 'C', groupName: 'TON C', status: 'in_progress',
    stays: [stay('c1', '2027-01-15', 'h1')],
    negotiation: { c1: { steps: [], checks: { optionHeld: { at: '2026-12-21T09:00:00Z', byId: 'u1', byName: 'Said' } } } },
  },
  { id: 'D', groupName: 'TON D', status: 'confirmed', stays: [stay('d1', '2027-02-05', 'h3')], negotiation: {} },
] as unknown as Reservation[]

test('performance: office days in Morocco time', () => {
  assert.equal(officeDay('2026-12-20T23:30:00Z'), '2026-12-20')
  assert.equal(officeDay('2027-07-01T23:30:00Z'), '2027-07-01')
  assert.deepEqual(lastDays('2026-12-21', 3), ['2026-12-19', '2026-12-20', '2026-12-21'])
  assert.deepEqual(lastDays('2027-03-01', 2), ['2027-02-28', '2027-03-01'])
})

test('performance: stays secured per staff member and day', () => {
  const rows = securedByStaff(reservations, lastDays('2026-12-21', 7))
  assert.deepEqual(
    rows.map((r) => [r.name, r.total, Object.keys(r.days)]),
    [
      ['Said', 1, ['2026-12-20']],
      ['Yasmine', 1, ['2026-12-21']],
    ],
  )
  assert.equal(rows[0].days['2026-12-20'][0].groupName, 'TON A')
  assert.deepEqual(securedByStaff(reservations, ['2026-12-01']), [])
})

test('performance: monthly progress by month of arrival', () => {
  const months = monthlyProgress(reservations, () => undefined)
  assert.deepEqual(months, [
    { month: '2027-01', total: 3, unassigned: 0, secured: 2, approved: 1 },
    { month: '2027-02', total: 2, unassigned: 1, secured: 1, approved: 1 },
  ])
  assert.equal(percent(2, 3), 67)
  assert.equal(percent(0, 0), 0)
})
