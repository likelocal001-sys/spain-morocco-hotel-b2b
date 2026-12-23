import assert from 'node:assert/strict'
import { test } from 'node:test'
import { billTerms, expectedCityTax, focFree, invoiceCauses, invoiceMatch, invoiceMatches, stayBill } from '@/lib/stay-bill'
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
  // Net rates rounded to the cent (€69.0909…) come to a cent less: only the email's own rates match to the cent.
  assert.equal(net.net, 1159.99)
  assert.deepEqual(net.vatAdded, { percent: 10, amount: 116 })
  assert.equal(net.total, 1275.99)
  assert.ok(!invoiceMatches(1276, net))
  assert.deepEqual(invoiceCauses(1276, net), [{ kind: 'rounding' }])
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

test('to the cent: VAT on the whole amount or line by line, both accepted', () => {
  const terms = billTerms({ ratesIncludeVat: false } as Hotel, undefined, 'Madrid')
  const bill = stayBill({ single: 10.05, twin: 10.05 }, { single: 1, twin: 1, triple: 0 }, 1, terms)!
  assert.equal(bill.total, 22.11)
  assert.equal(bill.altTotal, 22.12)
  assert.equal(invoiceMatch(22.11, bill), 22.11)
  assert.equal(invoiceMatch(22.12, bill), 22.12)
  assert.equal(invoiceMatch(22.13, bill), undefined)
  // Floating point never spoils a cent: 0.1 + 0.2.
  assert.ok(invoiceMatches(0.3, stayBill({ single: 0.1, twin: 0.2 }, { single: 1, twin: 1, triple: 0 }, 1)!))
})

// ibis Styles Arles, TON 0115 93 EKF: 13 twins at €64 and 3 singles at €55 (VAT included), taxe de séjour
// €2.45 × 29 persons = €71.05; invoice €1,068.05.
test('the Arles invoice: rooms part to the cent, city tax apart, and what explains a difference', () => {
  const arles = { ratesIncludeVat: true, focNone: true, cityTax: { amount: 2.45 } } as Hotel
  const held = { single: 3, twin: 13, triple: 0 }
  const bill = stayBill({ single: 55, twin: 64 }, held, 1, billTerms(arles, undefined, 'Arles'))!
  const tax = expectedCityTax(billTerms(arles, undefined, 'Arles').cityTax, held, 1)!
  assert.deepEqual(tax, { perNight: 2.45, persons: 29, nights: 1, amount: 71.05 })
  assert.ok(invoiceMatches(997, bill))
  // The invoice carries the city tax: asked again without it.
  assert.deepEqual(invoiceCauses(1068.05, bill, undefined, tax.amount), [{ kind: 'cityTax', amount: 71.05 }])
  // The system still on 15 twins: two twins too many.
  const fifteen = stayBill({ single: 55, twin: 64 }, { single: 3, twin: 15, triple: 0 }, 1, billTerms(arles, undefined, 'Arles'))!
  assert.deepEqual(invoiceCauses(997, fifteen), [{ kind: 'rooms', type: 'twin', delta: -2 }])
  // Both at once: city tax on the invoice and two twins fewer.
  assert.deepEqual(invoiceCauses(1068.05, fifteen, undefined, 71.05), [{ kind: 'cityTax', amount: 71.05 }, { kind: 'rooms', type: 'twin', delta: -2 }])
  // A free single the hotel left out.
  const foc = billTerms({ ...arles, focNone: false, foc: { every: 20, free: 1, basis: 'persons' } } as Hotel, undefined, 'Arles')
  const withFoc = stayBill({ single: 55, twin: 64 }, held, 1, foc)!
  assert.ok(invoiceCauses(997, withFoc).some((c) => c.kind === 'focMissing'))
  // This booking's email overrides the hotel's rule and tax.
  assert.equal(billTerms(arles, { focNone: true, cityTax: { amount: 1.65 } }, 'Arles').cityTax?.amount, 1.65)
  assert.equal(billTerms({ ...arles, foc: { every: 20, free: 1 } } as Hotel, { focNone: true }, 'Arles').foc, undefined)
})
