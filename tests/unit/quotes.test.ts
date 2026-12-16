// A hotel's price for a group: every term chosen, prices range-checked, proof attached. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkQuote, emptyDraft, parseAmount, quoteIsStale, quoteTotal, type QuoteDraft } from '@/lib/quotes'

const stay = { checkIn: '2027-03-10', checkOut: '2027-03-12' }
const rooms = { single: 1, twin: 10, triple: 0 }
const full = (patch: Partial<QuoteDraft> = {}): QuoteDraft => ({
  ...emptyDraft(),
  basis: 'room',
  prices: { single: '80', twin: '95' },
  breakfast: 'included',
  vat: 'included',
  cityTax: 'none',
  evidence: { name: 'a.png', size: 1, path: 'evidence/a.png' },
  confirmed: true,
  ...patch,
})

test('amounts as staff type them', () => {
  assert.equal(parseAmount('95'), 95)
  assert.equal(parseAmount('95,50'), 95.5)
  assert.equal(parseAmount('1.250,00 €'), 1250)
  assert.equal(parseAmount('1.250'), 1250)
  assert.equal(parseAmount('95.5'), 95.5)
  assert.ok(Number.isNaN(parseAmount('95 / 100')))
  assert.ok(Number.isNaN(parseAmount('')))
})

test('nothing is assumed: an empty form lists every required term', () => {
  const codes = checkQuote(emptyDraft(), stay, rooms, '2026-12-16').problems.map((p) => p.code)
  assert.deepEqual(codes, ['basis', 'price', 'price', 'breakfast', 'vat', 'cityTax', 'evidence', 'confirm'])
})

test('prices are checked per room and night, whatever basis the hotel used', () => {
  const low = checkQuote(full({ basis: 'person', prices: { single: '80', twin: '9' } }), stay, rooms, '2026-12-16')
  assert.deepEqual(low.problems, [{ code: 'priceLow', type: 'twin', perRoom: 18 }])
  const ok = checkQuote(full({ basis: 'person', prices: { single: '80', twin: '47,50' } }), stay, rooms, '2026-12-16')
  assert.deepEqual(ok.problems, [])
  assert.deepEqual(ok.quote!.perRoom, { single: 80, twin: 95 })
  assert.deepEqual(ok.quote!.forStay, { ...stay, rooms })
  const total = checkQuote(full({ prices: { single: '80', twin: '9500' } }), stay, rooms, '2026-12-16')
  assert.equal(total.problems[0].code, 'priceHigh')
  // The triple must be priced when the group has triples.
  assert.equal(checkQuote(full(), stay, { ...rooms, triple: 1 }, '2026-12-16').problems[0].code, 'price')
})

test('a term charged apart needs its amount; the confirmation and proof are required', () => {
  const codes = (d: QuoteDraft) => checkQuote(d, stay, rooms, '2026-12-16').problems.map((p) => p.code)
  assert.deepEqual(codes(full({ breakfast: 'extra' })), ['breakfastPrice'])
  assert.deepEqual(codes(full({ cityTax: 'extra', cityTaxAmount: '40' })), ['cityTaxAmount'])
  assert.deepEqual(codes(full({ evidence: undefined, confirmed: false })), ['evidence', 'confirm'])
  assert.deepEqual(codes(full({ mailUrl: 'outlook mail' })), ['mailUrl'])
  assert.deepEqual(codes(full({ optionUntil: '2027-04-01' })), ['optionUntil'])
})

test('group total with everything the hotel charges apart', () => {
  const { quote } = checkQuote(
    full({ breakfast: 'extra', breakfastPrice: '10', vat: 'extra', cityTax: 'extra', cityTaxAmount: '2,5' }),
    stay,
    rooms,
    '2026-12-16',
  )
  const t = quoteTotal(quote!, rooms, 2)
  // rooms (80 + 950) × 2 = 2060; breakfast 10 × 21 × 2 = 420; IVA 10 % of 2480 = 248; tax 2.5 × 21 × 2 = 105
  assert.deepEqual(t, { people: 21, nights: 2, rooms: 2060, breakfast: 420, vat: 248, cityTax: 105, total: 2833 })
  assert.equal(quoteIsStale(quote!, stay, rooms), false)
  assert.equal(quoteIsStale(quote!, { ...stay, checkOut: '2027-03-13' }, rooms), true)
  assert.equal(quoteIsStale(quote!, stay, { ...rooms, twin: 12 }), true)
})
