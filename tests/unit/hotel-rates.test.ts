// Rates in the hotel record: every term is required, typos are caught, a change needs a new confirmation. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkRates, cityTaxMode, hasRates, rateTermsChanged, termsKey, type RateTerms } from '@/lib/hotel-rates'

const TODAY = '2026-12-16'
const full = (): Partial<RateTerms> => ({
  rates: { single: 90, twin: 110, triple: 140 },
  ratesValidFrom: '2027-01-01',
  ratesValidTo: '2027-03-31',
  ratesIncludeBreakfast: true,
  ratesIncludeVat: true,
  cityTax: { amount: 2.5 },
  ratesEvidence: { path: 'evidence/x.png', name: 'x.png' } as RateTerms['ratesEvidence'],
})
const codes = (form: Partial<RateTerms>, confirmed = true) => checkRates(form, confirmed, TODAY).problems.map((p) => p.code)

test('rates: a complete, confirmed entry passes', () => {
  assert.deepEqual(codes(full()), [])
})

test('rates: nothing preselected — every term is asked for', () => {
  const got = codes({ rates: { twin: 110 } }, false)
  assert.deepEqual(got, ['rate', 'season', 'breakfast', 'vat', 'cityTax', 'evidence', 'confirm'])
})

test('rates: a per-person price or a total is flagged by range', () => {
  const low = checkRates({ ...full(), rates: { single: 9, twin: 110 } }, true, TODAY).problems
  assert.deepEqual(low, [{ code: 'rateLow', type: 'single', value: 9 }])
  const high = checkRates({ ...full(), rates: { single: 90, twin: 2200 } }, true, TODAY).problems
  assert.deepEqual(high, [{ code: 'rateHigh', type: 'twin', value: 2200 }])
})

test('rates: season must be in order and not over', () => {
  assert.deepEqual(codes({ ...full(), ratesValidTo: '2026-12-31', ratesValidFrom: '2027-01-01' }), ['seasonOrder'])
  assert.deepEqual(codes({ ...full(), ratesValidFrom: '2026-01-01', ratesValidTo: '2026-03-01' }), ['seasonPast'])
})

test('rates: room only needs the breakfast price; extra city tax needs its amount', () => {
  assert.deepEqual(codes({ ...full(), ratesIncludeBreakfast: false }), ['breakfastPrice'])
  assert.deepEqual(codes({ ...full(), ratesIncludeBreakfast: false, breakfastPrice: 12 }), [])
  assert.deepEqual(codes({ ...full(), cityTax: { amount: 40 } }), ['cityTaxAmount'])
  assert.deepEqual(codes({ ...full(), cityTax: { amount: 0 } }), [])
  assert.deepEqual(codes({ ...full(), cityTax: { amount: 0, included: true } }), [])
})

test('rates: city tax modes', () => {
  assert.equal(cityTaxMode(undefined), undefined)
  assert.equal(cityTaxMode({ amount: 0 }), 'none')
  assert.equal(cityTaxMode({ amount: 3 }), 'extra')
  assert.equal(cityTaxMode({ amount: 3, included: true }), 'included')
})

test('rates: warnings for odd room order; mail link must be https', () => {
  const w = checkRates({ ...full(), rates: { single: 130, twin: 110, triple: 100 } }, true, TODAY).warnings.map((x) => x.code)
  assert.deepEqual(w.sort(), ['singleAboveTwin', 'tripleBelowTwin'])
  assert.deepEqual(codes({ ...full(), ratesMailUrl: 'outlook mail' }), ['mailUrl'])
})

test('rates: changing an amount or a term changes the key (so the confirmation is reset); evidence does not', () => {
  const a = full()
  assert.equal(rateTermsChanged(a, a), false)
  assert.notEqual(termsKey(a), termsKey({ ...a, rates: { ...a.rates, twin: 111 } }))
  assert.notEqual(termsKey(a), termsKey({ ...a, ratesIncludeVat: false }))
  assert.notEqual(termsKey(a), termsKey({ ...a, cityTax: { amount: 3 } }))
  assert.equal(termsKey(a), termsKey({ ...a, ratesEvidence: undefined }))
  assert.equal(hasRates({}), false)
  assert.equal(hasRates(a), true)
})
