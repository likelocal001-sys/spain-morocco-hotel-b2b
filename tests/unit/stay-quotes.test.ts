// Candidate hotels' prices and reading a pasted hotel email. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chooseQuotePatch, quoteNightly, readQuoteText, sortQuotes } from '@/lib/stay-quotes'
import type { Hotel, Reservation } from '@/lib/types'

const hotels = [
  { id: 'a', nameEs: 'Hotel Sevilla Center', contacts: [{ id: '1', name: '', email: 'grupos@sevillacenter.es', phone: '' }] },
  { id: 'b', nameEs: 'Sevilla', contacts: [] },
  { id: 'c', nameEs: 'Gran Hotel Lar', contacts: [{ id: '2', name: '', email: 'lar@gmail.com', phone: '' }] },
] as unknown as Hotel[]

test('read: Spanish answer with room counts, DUI and the meal basis', () => {
  const r = readQuoteText(
    `De: Grupos <reservas@sevillacenter.es>
Buenos días, para las fechas 22/01/2027 - 23/01/2027 les ofrecemos:
10 dobles: 120,00 € por habitación y noche
Doble uso individual: 95 €
Triple 150€
Régimen: alojamiento y desayuno, IVA incluido`,
    hotels,
  )
  assert.equal(r.hotelId, 'a')
  assert.deepEqual(r.rates, { single: 95, twin: 120, triple: 150 })
  assert.equal(r.sources.twin, '10 dobles: 120,00 € por habitación y noche')
  assert.equal(r.board, 'bb')
  assert.deepEqual(r.issues, [])
})

test('read: English, thousands separators, half board, hotel by its name', () => {
  const r = readQuoteText('Hotel Sevilla Center\nSingle room EUR 1.050,50 / Twin 1,200.00\nHalf board', hotels)
  assert.equal(r.hotelId, 'a')
  // "Single … / Twin …" on one line: each price is the first one after its room word.
  assert.deepEqual(r.rates, { single: 1050.5, twin: 1200 })
  assert.equal(r.board, 'hb')
})

test('read: two prices for one room type (by date) are not filled', () => {
  const r = readQuoteText('Doble 22/01: 120 €\nDoble 23/01: 140 €\nIndividual 100 €', hotels)
  assert.equal(r.rates.twin, undefined)
  assert.equal(r.rates.single, 100)
  assert.deepEqual(r.issues, [{ code: 'conflict', type: 'twin', values: [120, 140] }])
})

test('read: per person prices and supplements are not filled', () => {
  const r = readQuoteText('Doble: 65 € por persona y noche\nSuplemento individual: 40 €', hotels)
  assert.deepEqual(r.rates, {})
  assert.deepEqual(
    r.issues.map((i) => `${i.code}:${'type' in i ? i.type : ''}`),
    ['perPerson:twin', 'supplement:single'],
  )
})

test('read: several meal bases or hotels → left empty', () => {
  const r = readQuoteText('Doble AD 100 €\nMedia pensión: suplemento 25 €\nAlojamiento y desayuno', hotels)
  assert.equal(r.board, undefined)
  assert.ok(r.issues.some((i) => i.code === 'board'))
  const two = readQuoteText('Gran Hotel Lar y Hotel Sevilla Center: doble 100', hotels)
  assert.equal(two.hotelId, undefined)
  assert.ok(two.issues.some((i) => i.code === 'hotel'))
})

test('read: a common mail domain does not pick a hotel; nothing read from an unrelated text', () => {
  assert.equal(readQuoteText('from someone@gmail.com\nDoble 90', hotels).hotelId, undefined)
  assert.equal(readQuoteText('from lar@gmail.com\nDoble 90', hotels).hotelId, 'c')
  const none = readQuoteText('Gracias por su correo, le contestamos mañana.', hotels)
  assert.deepEqual(none.rates, {})
  assert.equal(none.board, undefined)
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
  const patch = chooseQuotePatch(r, 's1', { hotelId: 'a', rates: { twin: 120, single: 95 } }, (id) => (id === 'a' ? hotel : undefined), { id: 'u', name: 'Said' }, 'T')
  assert.equal(patch.stays?.[0].hotelId, 'a')
  assert.equal(patch.status, 'in_progress')
  const n = patch.negotiation!.s1
  assert.deepEqual(n.rates, { twin: 120, single: 95 })
  assert.equal(n.ratesSource, 'candidate')
  assert.deepEqual(n.steps, ['quoteRequested', 'quoteReceived'])
  assert.deepEqual(n.checks?.quoteReceived, { at: 'T', byId: 'u', byName: 'Said' })
})
