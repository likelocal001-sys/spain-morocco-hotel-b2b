// Hotels' quotes compared for one stay. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blockShortfall, chooseQuotePatch, quoteNightly, sortQuotes, stayQuoteFromRow } from '@/lib/stay-quotes'
import type { Hotel, Reservation } from '@/lib/types'

test('quotes: rows read back with the spreadsheet\'s columns', () => {
  const q = stayQuoteFromRow({
    id: 1, reservation_id: 'R1', stay_id: 's1', hotel_id: 'a', rates: { twin: 120, single: 0, triple: null } as never,
    board: 'bb', vat_included: true, foc_every: 25, foc_free: 1, block_rooms: 12, deposit: '30', conditions: 'Cancelación 30 días',
    created_at: 'T', created_by_name: 'Said', updated_at: 'T', updated_by_name: 'Said',
  })
  assert.deepEqual(q.rates, { twin: 120 })
  assert.deepEqual(q.foc, { every: 25, free: 1 })
  assert.equal(q.deposit, 30)
  assert.equal(q.vatIncluded, true)
  assert.equal(blockShortfall(q, { single: 1, twin: 13, triple: 0 }), 2)
  assert.equal(blockShortfall({ blockRooms: undefined }, { single: 1, twin: 13, triple: 0 }), 0)
})

test('quotes: nightly totals, cheapest first, missing prices last', () => {
  const rooms = { single: 1, twin: 10, triple: 0 }
  const q = (id: number, rates: object, at: string) => ({ id, rates, createdAt: at })
  assert.equal(quoteNightly({ rates: { single: 90, twin: 100 } }, rooms), 1090)
  assert.equal(quoteNightly({ rates: { twin: 100 } }, rooms), undefined)
  const sorted = sortQuotes([q(1, { twin: 100 }, '1'), q(2, { single: 90, twin: 110 }, '2'), q(3, { single: 80, twin: 100 }, '3')], rooms)
  assert.deepEqual(sorted.map((x) => x.id), [3, 2, 1])
})

test('choose: the stay gets the hotel, these prices and steps 1–2', () => {
  const r = {
    id: 'R1',
    status: 'pending',
    stays: [{ id: 's1', city: 'Sevilla', checkIn: '2027-01-22', checkOut: '2027-01-23', stars: 4 }],
    negotiation: {},
  } as unknown as Reservation
  const hotel = { id: 'a', nameEs: 'Hotel Sevilla Center', rates: { twin: 80 } } as unknown as Hotel
  const patch = chooseQuotePatch(r, 's1', { hotelId: 'a', rates: { twin: 120, single: 95 }, deposit: 30 }, (id) => (id === 'a' ? hotel : undefined), { id: 'u', name: 'Said' }, 'T')
  assert.equal(patch.stays?.[0].hotelId, 'a')
  assert.equal(patch.status, 'in_progress')
  const n = patch.negotiation!.s1
  assert.deepEqual(n.rates, { twin: 120, single: 95 })
  assert.equal(n.ratesSource, 'candidate')
  assert.equal(n.deposit, 30)
  assert.deepEqual(n.steps, ['quoteRequested', 'quoteReceived'])
  assert.deepEqual(n.checks?.quoteReceived, { at: 'T', byId: 'u', byName: 'Said' })
})
