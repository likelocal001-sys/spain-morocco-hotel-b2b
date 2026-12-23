import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildTodos, staffLoads, todoLevel, todosOf } from '@/lib/todo'
import type { Hotel, Reservation } from '@/lib/types'

const now = new Date('2026-12-23T10:00:00')
const yasmine = { id: 'y', name: 'Yasmine' }
const ilyass = { id: 'i', name: 'ilyass' }
const hotel = (id: string) =>
  ({ id, nameEs: id, city: 'Madrid', stars: 4, contacts: [], rates: { single: 50, twin: 60 }, ratesIncludeBreakfast: true, ratesIncludeVat: true, focNone: true, cityTax: { amount: 0 } }) as unknown as Hotel
const hotels: Record<string, Hotel> = { a: hotel('a'), b: hotel('b') }
const hotelById = (id?: string) => (id ? hotels[id] : undefined)
const proof = { at: '2026-12-20T10:00:00Z', byId: 'y', byName: 'Y', evidence: { name: 'x.png', size: 1, path: 'e/x.png' } }

const base = (over: Partial<Reservation> = {}) =>
  ({
    id: 'R1',
    groupName: 'KCT 0108 LM',
    status: 'in_progress',
    createdAt: '2026-12-01T00:00:00Z',
    checkIn: '2027-01-08',
    checkOut: '2027-01-10',
    pax: 24,
    rooms: { single: 3, twin: 10, triple: 0 },
    assignee: yasmine,
    stays: [
      { id: 's1', city: 'Madrid', checkIn: '2027-01-08', checkOut: '2027-01-09', stars: 4, hotelId: 'a', owner: ilyass },
      { id: 's2', city: 'Toledo', checkIn: '2027-01-09', checkOut: '2027-01-10', stars: 4, hotelId: 'b' },
    ],
    negotiation: {
      s1: { steps: ['optionHeld'], checks: { optionHeld: proof }, release: { days: 21, policy: 'x', at: proof.at, byName: 'Y' } },
      s2: { steps: ['optionHeld'], checks: { optionHeld: proof }, release: { days: 21, policy: 'x', at: proof.at, byName: 'Y' } },
    },
    ...over,
  }) as unknown as Reservation

test('a room change is one task per hotel, for its city owner (the manager for a city nobody owns)', () => {
  const r = base({
    roomChange: { status: 'open', requestedAt: '2026-12-22T09:00:00Z', requestedBy: 'agency', source: 'status', from: { single: 3, twin: 10, triple: 0 }, to: { single: 3, twin: 14, triple: 0 }, hotelUpdated: {} },
  })
  const todos = buildTodos([r], hotelById, now).filter((x) => x.kind === 'roomRequest')
  assert.deepEqual(todos.map((x) => [x.hotel?.id, x.owner?.id]), [['a', 'i'], ['b', undefined]])
  // More rooms are asked the same working day: 8 hours on, already late.
  assert.equal(todoLevel(todos[0], now), 'overdue')
  assert.equal(todosOf(todos, { id: 'i', role: 'staff' }).length, 1)
  assert.equal(todosOf(todos, { id: 'admin', role: 'admin' })[0].hotel?.id, 'b')
})

test('group work goes to the assignee: agency edits, rooming list, a change closed unapplied', () => {
  const r = base({
    checkIn: '2027-01-03',
    // An edit applied at once (no hotel contacted yet) is not work; one to a booking with the hotels is.
    revisions: [
      { id: 'v0', at: '2026-12-21T08:00:00Z', before: {}, after: {}, seen: false },
      { id: 'v', at: '2026-12-22T08:00:00Z', before: {}, after: {}, seen: false, status: 'approved' },
    ] as never,
    roomHistory: [{ at: '2026-12-22T08:00:00Z', source: 'status', pax: 20, rooms: { single: 3, twin: 12, triple: 0 } }],
  })
  const todos = buildTodos([r], hotelById, now)
  assert.deepEqual(todos.map((x) => [x.kind, x.owner?.id]).sort(), [['revision', 'y'], ['rooming', 'y'], ['ruleDrift', 'y']])
  assert.equal(todos.find((x) => x.kind === 'revision')?.count, 1)
  // Nothing at all for edits made before any hotel was contacted.
  const fresh = base({ revisions: [{ id: 'v0', at: '2026-12-21T08:00:00Z', before: {}, after: {}, seen: false }] as never })
  assert.deepEqual(buildTodos([fresh], hotelById, now), [])
})

test('the nearest departure comes first', () => {
  const far = base({ id: 'FAR', checkIn: '2027-03-01', checkOut: '2027-03-03', cancelRequest: { status: 'open', requestedAt: '2026-12-01T00:00:00Z' } })
  const near = base({ id: 'NEAR', checkIn: '2027-01-08', cancelRequest: { status: 'open', requestedAt: '2026-12-22T00:00:00Z' } })
  assert.deepEqual(buildTodos([far, near], hotelById, now).map((x) => x.r.id), ['NEAR', 'FAR'])
})

test('hotel records missing: release terms, invoice total, price information', () => {
  const r = base({
    negotiation: {
      s1: { steps: ['optionHeld', 'invoiceReceived'], checks: { optionHeld: proof, invoiceReceived: proof } },
      s2: { steps: ['optionHeld'], checks: { optionHeld: proof }, release: { days: 21, policy: 'x', at: proof.at, byName: 'Y' } },
    } as never,
  })
  hotels.b = { ...hotel('b'), ratesIncludeVat: undefined } as Hotel
  const todos = buildTodos([r], hotelById, now)
  hotels.b = hotel('b')
  assert.deepEqual(todos.map((x) => `${x.kind}:${x.stay?.id}`).sort(), ['hotelPrice:s2', 'invoiceTotal:s1', 'releaseTerms:s1'])
  // Done once the total is checked and the terms typed.
  const done = base({
    negotiation: {
      ...base().negotiation,
      s1: { ...base().negotiation!.s1, steps: ['optionHeld', 'invoiceReceived'], checks: { optionHeld: proof, invoiceReceived: { ...proof, invoice: { total: 1000 } } } },
    } as never,
  })
  assert.deepEqual(buildTodos([done], hotelById, now), [])
})

test('cancelled or finished groups have nothing; loads count late work per person', () => {
  assert.deepEqual(buildTodos([base({ status: 'cancelled', cancelRequest: { status: 'open', requestedAt: '2026-12-22T00:00:00Z' } })], hotelById, now), [])
  assert.deepEqual(buildTodos([base({ checkIn: '2026-12-01', checkOut: '2026-12-05', cancelRequest: { status: 'open', requestedAt: '2026-11-22T00:00:00Z' } })], hotelById, now), [])
  const r = base({ cancelRequest: { status: 'open', requestedAt: '2026-12-22T00:00:00Z' }, assignee: undefined, checkIn: '2027-01-05' })
  const loads = staffLoads(buildTodos([r], hotelById, now), now)
  assert.equal(loads[0].owner, undefined)
  // The cancellation and the missing assignee are late; the rooming list is due later.
  assert.deepEqual([loads[0].total, loads[0].overdue], [3, 2])
})
