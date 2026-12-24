import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceLogLine, withPriceLog } from '../../lib/hotel-price-log'
import { stayPriceGaps } from '../../lib/hotel-terms'
import { quoteDiffs } from '../../lib/stay-quotes'
import type { Hotel } from '../../lib/types'

const bare = { id: 'h', nameEs: 'M.A Princesa Ana', city: 'Granada', stars: 4, contacts: [], feeRate: 3, busParking: true, notes: '' } as Hotel

test("a hotel without prices on file: this booking's quote fills them in", () => {
  assert.deepEqual(stayPriceGaps(bare), ['rates', 'ratesBasis', 'cityTax', 'vat', 'foc'])
  // Chosen from the comparison table: rates, VAT and FOC of this group's answer.
  assert.deepEqual(stayPriceGaps(bare, { rates: { single: 57.5, twin: 67 }, ratesSource: 'candidate', vatIncluded: true, foc: { every: 20, free: 1 } }), ['cityTax'])
  // Step 4 typed every term from the hotel's email.
  assert.deepEqual(
    stayPriceGaps(bare, { rates: { twin: 67 }, quote: { at: 'x', byId: 'u', byName: 'u' }, vatIncluded: false, focNone: true, cityTax: { amount: 0 } }),
    [],
  )
})

test('step 4 is checked against the chosen answer of the comparison table', () => {
  const quote = { rates: { single: 57.5, twin: 67 }, vatIncluded: true, foc: { every: 20, free: 1 }, deposit: 25 }
  assert.deepEqual(quoteDiffs({ rates: { single: 57.5, twin: 67 }, vatIncluded: true, foc: { every: 20, free: 1 }, deposit: 25 }, quote, ['single', 'twin']), [])
  assert.deepEqual(
    quoteDiffs({ rates: { single: 57.5, twin: 70 }, vatIncluded: false, focNone: true, deposit: 30 }, quote, ['single', 'twin']).map((d) => d.code),
    ['rate', 'vat', 'foc', 'deposit'],
  )
  assert.deepEqual(quoteDiffs({ rates: { twin: 70 } }, undefined, ['twin']), [])
})

test("every price a hotel gave is kept in its notes by date, once", () => {
  const entry = {
    on: '2026-12-24',
    group: 'KCT 0115',
    checkIn: '2027-01-15',
    checkOut: '2027-01-16',
    rates: { single: 57.5, twin: 67 },
    currency: 'EUR',
    board: 'bb' as const,
    vatIncluded: true,
    foc: { every: 20, free: 1 },
    deposit: 25,
    source: 'quote' as const,
    by: 'bouguidou said',
  }
  assert.equal(priceLogLine(entry), '2026-12-24 · KCT 0115 · 15/01/2027–16/01/2027 · SGL 57.50 / TWN 67 EUR · BB · IVA incl. · FOC 1/20 · Dep. 25% · cotización (bouguidou said)')
  const once = withPriceLog({ ...bare, notes: 'Parking en la calle' }, entry)!
  assert.match(once.notes, /^Parking en la calle\n\n— Precios \/ 가격 기록 —\n2026-12-24 · KCT 0115/)
  // The same price typed again the next day is not logged twice; a new price is added below.
  assert.equal(withPriceLog(once, { ...entry, on: '2026-12-25' }), undefined)
  const twice = withPriceLog(once, { ...entry, on: '2026-12-26', rates: { single: 60, twin: 70 }, source: 'block' })!
  assert.equal(twice.notes.split('\n').length, 5)
  assert.match(twice.notes, /SGL 60 \/ TWN 70 EUR .* mail \(bouguidou said\)$/)
})

test('an empty hotel record is filled from the first conditions email, never overwritten', async () => {
  const { fillEmptyHotelTerms } = await import('../../lib/hotel-terms')
  const terms = { rates: { single: 57.5, twin: 67 }, vatIncluded: true, board: 'bb' as const, foc: { every: 20, free: 1, basis: 'persons' as const }, cityTax: { amount: 0, included: true } }
  const out = fillEmptyHotelTerms(bare, terms)!
  assert.deepEqual(out.filled, ['rates', 'vat', 'board', 'foc', 'cityTax'])
  assert.equal(out.hotel.rates?.twin, 67)
  assert.equal(out.hotel.ratesIncludeBreakfast, true)
  // Filled once: a later email with other prices changes nothing in the record.
  assert.equal(fillEmptyHotelTerms(out.hotel, { ...terms, rates: { twin: 90 }, board: 'ro' }), undefined)
  // A record with some fields keeps them; only the empty ones are filled.
  const some = fillEmptyHotelTerms({ ...bare, ratesIncludeVat: false, rates: { twin: 80 } }, terms)!
  assert.deepEqual(some.filled, ['board', 'foc', 'cityTax'])
  assert.equal(some.hotel.ratesIncludeVat, false)
  assert.equal(some.hotel.rates?.twin, 80)
})
