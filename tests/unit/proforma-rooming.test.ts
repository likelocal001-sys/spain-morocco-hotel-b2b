// A hotel without a deposit gives its proforma only with the final rooming list: it is not asked before. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proformaWaitsForRooming, stayHasDeposit } from '@/lib/hotel-approval'
import type { Reservation } from '@/lib/types'

const stay = { id: 's1', hotelId: 'h1' }
const base = (n: object, extra: object = {}) =>
  ({ negotiation: { s1: { steps: [], ...n } }, ...extra }) as unknown as Reservation

test('proforma: no deposit, no final rooming list → wait', () => {
  assert.equal(stayHasDeposit(base({ deposit: 0 }), stay), false)
  assert.equal(proformaWaitsForRooming(base({ deposit: 0 }), stay), true)
  assert.equal(proformaWaitsForRooming(base({}), stay), true)
})

test('proforma: a deposit (quote, split payments or what the agency confirmed) → ask as usual', () => {
  assert.equal(proformaWaitsForRooming(base({ deposit: 30 }), stay), false)
  assert.equal(proformaWaitsForRooming(base({ depositSchedule: [{ percent: 50, due: '2027-01-01' }] }), stay), false)
  assert.equal(proformaWaitsForRooming(base({ deposit: 0 }, { hotelApprovals: { s1: { hotelId: 'h1', deposit: 20 } } }), stay), false)
  // An approval for another hotel says nothing about this one.
  assert.equal(proformaWaitsForRooming(base({ deposit: 0 }, { hotelApprovals: { s1: { hotelId: 'h2', deposit: 20 } } }), stay), true)
})

test('proforma: the final rooming list given (uploaded or applied at every hotel) → ask', () => {
  assert.equal(proformaWaitsForRooming(base({ deposit: 0 }, { roomingList: { name: 'rooming.xlsx', size: 1, path: 'p' } }), stay), false)
  assert.equal(proformaWaitsForRooming(base({ deposit: 0 }, { roomsFinal: { at: 'x' } }), stay), false)
})
