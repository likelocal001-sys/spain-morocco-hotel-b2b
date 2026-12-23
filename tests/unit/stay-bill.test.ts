import assert from 'node:assert/strict'
import { test } from 'node:test'
import { billTerms, focFree, invoiceMatches, stayBill } from '@/lib/stay-bill'
import type { Hotel } from '@/lib/types'

// TON 0115 93 EKF at the Abades Nevada Palace: 15 twins at €76 and 3 singles at €68, one night, VAT included,
// 1 free every 20 guests (the guide's single). The hotel invoiced €1,276.
const rooms = { single: 3, twin: 15, triple: 0 }
const rates = { single: 68, twin: 76 }
const nevada = { ratesIncludeVat: true, foc: { every: 20, free: 1, basis: 'persons' } } as Hotel

test('free rooms come off as the hotel invoices them', () => {
  const bill = stayBill(rates, rooms, 1, billTerms(nevada, undefined, 'Granada'))!
  assert.equal(bill.gross, 1344)
  assert.deepEqual(bill.foc, { type: 'single', rooms: 1, amount: 68 })
  assert.equal(bill.vatAdded, undefined, 'VAT already in the rates')
  assert.equal(bill.total, 1276)
  assert.ok(invoiceMatches(1276, bill.total))
  assert.ok(!invoiceMatches(1344, bill.total))
})

test('VAT is added when the rates were given without it', () => {
  // The same stay quoted net: €69.09 and €61.82 + IVA 10 %.
  const net = stayBill({ single: 61.82, twin: 69.09 }, rooms, 1, billTerms({ ...nevada, ratesIncludeVat: false }, undefined, 'Granada'))!
  // The hotel's base rates are rounded to the cent (€69.0909…): the invoice matches within the tolerance.
  assert.equal(net.net, 1159.99)
  assert.deepEqual(net.vatAdded, { percent: 10, amount: 116 })
  assert.equal(net.total, 1275.99)
  assert.ok(invoiceMatches(1276, net.total))
  // This booking's quote overrides the hotel: its email said VAT included.
  const quoted = stayBill(rates, rooms, 1, billTerms({ ...nevada, ratesIncludeVat: false }, { vatIncluded: true }, 'Granada'))!
  assert.equal(quoted.total, 1276)
  // Morocco: TVA 20 %.
  assert.equal(billTerms({ ratesIncludeVat: false } as Hotel, undefined, 'Marrakech').vatPercent, 20)
})

test('FOC by rooms or by guests, and which room is free', () => {
  assert.equal(focFree({ every: 20, free: 1 }, rooms), undefined, '18 rooms: none by rooms')
  assert.deepEqual(focFree({ every: 20, free: 1, basis: 'persons' }, rooms), { type: 'single', rooms: 1 })
  assert.deepEqual(focFree({ every: 10, free: 1, roomType: 'twin' }, rooms), { type: 'twin', rooms: 1 })
  // No single booked: the cheapest room booked.
  assert.deepEqual(focFree({ every: 10, free: 1 }, { single: 0, twin: 12, triple: 2 }, { twin: 80, triple: 100 }), { type: 'twin', rooms: 1 })
  // Never more free rooms than booked of that type.
  assert.deepEqual(focFree({ every: 5, free: 1, basis: 'persons' }, rooms), { type: 'single', rooms: 3 })
})

test('no hotel terms: the plain total, and none when a rate is missing', () => {
  assert.equal(stayBill(rates, rooms, 2)!.total, 2688)
  assert.equal(stayBill({ twin: 76 }, rooms, 1), undefined)
})
