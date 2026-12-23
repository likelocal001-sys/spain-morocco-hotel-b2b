import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amountsIn, compareReading, parseReading, redactInvoiceText, unverifiedAmounts } from '@/lib/invoice-reading'
import { billTerms, stayBill } from '@/lib/stay-bill'
import type { Hotel } from '@/lib/types'

// A made-up proforma laid out like the hotels' (all numbers, names and accounts invented).
const PROFORMA = `Proforma
REF : PRO2612-00000-000001
Votre référence personnalisée : TON 0999 11 ABC
Date : 18/12/2026
Emetteur
SAS EXEMPLE HOTELS
1 Avenue de la Gare
13200 Arles
TVA intracommunautaire : FR00123456789
SIRET : 12345678900012
Destinataire
TON EURASIA S.L.
C/ CALLE FALSA, 2
28013 MADRID
Identification number : B00000000
Tél : +33 4 90 00 00 00 · reservas@hotel-exemple.fr
Désignation Prix HT EUR Taux de TVA Prix unitaire EUR Qté Total HT EUR Total TTC EUR
17/01/2027 - chambre deux lits simples 58,18 € 10% 64,00 € 13 756,36 € 832,00 €
17/01/2027 - Chambre Single 50,00 € 10% 55,00 € 3 150,00 € 165,00 €
Taxe de séjour 71,05 € 0% 71,05 € 1 71,05 € 71,05 €
TVA 90,64 €
Total TTC 1 068,05 €
Échéance à payer 23/12/2026 50 % 534,03 €
Échéance à payer 03/01/2027 20 % 213,60 €
Échéance à payer 10/01/2027 30 % 320,42 €
1131500001080342811392
BIC - SWIFT EXAMFRPP000
IBAN FR76 1131 5000 0108 0342 8113 921
RCS Arles B 123 456 789 - TVA Intra-communautaire : FR00 123 456 789
Page : 1/2`

test('only price lines leave the server: no bank, company, tax number, address, contact or our names', () => {
  const sent = redactInvoiceText(PROFORMA, ['TON 0999 11 ABC']).join('\n')
  for (const secret of ['FR76', 'IBAN', 'SWIFT', 'SIRET', '12345678900012', '1131500001080342811392', 'TON EURASIA', 'TON 0999', 'MADRID', 'CALLE', 'Avenue', '13200', 'B00000000', '@', '+33', 'RCS', 'PRO2612'])
    assert.ok(!sent.includes(secret), `${secret} was sent`)
  for (const kept of ['chambre deux lits simples 58,18 € 10% 64,00 € 13 756,36 € 832,00 €', 'Taxe de séjour', 'Total TTC 1 068,05 €', '23/12/2026 50 % 534,03 €', 'Qté'])
    assert.ok(sent.includes(kept), `${kept} was dropped`)
  // Our names are blanked even inside a line that is kept.
  assert.ok(!redactInvoiceText('Groupe TON 0999 11 ABC 13 x 64,00 € = 832,00 €', ['TON 0999 11 ABC']).join('').includes('0999'))
})

test('amounts are found however the hotel prints them', () => {
  const found = amountsIn('1 068,05 € · 1.068,05 · 1,068.05 · 64,00 € · 2.45 · 13')
  for (const v of [106805, 6400, 245, 1300]) assert.ok(found.has(v), String(v))
})

test('the AI reading is checked: malformed fields dropped, made-up figures flagged', () => {
  assert.equal(parseReading({ lines: [] }), undefined)
  const r = parseReading({
    lines: [
      { kind: 'room', roomType: 'twin', label: 'chambre deux lits', quantity: 13, nights: 1, unitPrice: 64, amount: 832 },
      { kind: 'bogus', label: 'x', amount: 'nope' },
    ],
    total: 1068.05,
    payments: [{ due: '2026-12-23', percent: 50, amount: 534.03 }, { due: 'soon' }],
  })!
  assert.equal(r.lines.length, 1)
  assert.deepEqual(r.payments, [{ due: '2026-12-23', percent: 50, amount: 534.03 }])
  const sent = redactInvoiceText(PROFORMA).join('\n')
  assert.deepEqual(unverifiedAmounts(r, sent), [])
  assert.deepEqual(unverifiedAmounts({ ...r, total: 1125 }, sent), [1125])
})

// The system still holds 15 twins (the agency reduced to 13), a 1-per-20-guests free room and a single 50 % deposit.
const reading = parseReading({
  lines: [
    { kind: 'room', roomType: 'twin', label: 'chambre deux lits simples', quantity: 13, nights: 1, unitPrice: 64, unitPriceNet: 58.18, vatRate: 10, amount: 832 },
    { kind: 'room', roomType: 'single', label: 'Chambre Single', quantity: 3, nights: 1, unitPrice: 55, unitPriceNet: 50, vatRate: 10, amount: 165 },
    { kind: 'cityTax', label: 'Taxe de séjour', quantity: 29, amount: 71.05 },
  ],
  total: 1068.05,
  vatAmount: 90.64,
  payments: [
    { due: '2026-12-23', percent: 50, amount: 534.03 },
    { due: '2027-01-03', percent: 20, amount: 213.6 },
    { due: '2027-01-10', percent: 30, amount: 320.42 },
  ],
})!

test('the invoice against the system: what differs, line by line', () => {
  const hotel = { ratesIncludeVat: true, foc: { every: 20, free: 1, basis: 'persons' } } as Hotel
  const rooms = { single: 3, twin: 15, triple: 0 }
  const rates = { single: 55, twin: 64 }
  const terms = billTerms(hotel, undefined, 'Arles')
  const bill = stayBill(rates, rooms, 1, terms)!
  const checks = compareReading(reading, { bill, terms, rooms, rates, pax: 20, schedule: [{ percent: 50, due: '2026-12-17' }] })
  const by = (kind: string, type?: string) => checks.find((c) => c.kind === kind && (!type || ('type' in c && c.type === type)))
  assert.deepEqual(by('rooms', 'twin'), { kind: 'rooms', type: 'twin', ok: false, system: 15, invoice: 13 })
  assert.equal(by('rooms', 'single')?.ok, true)
  assert.equal(by('rate', 'twin')?.ok, true)
  assert.equal(by('rate', 'single')?.ok, true)
  assert.deepEqual(by('foc'), { kind: 'foc', ok: false, system: 1, invoice: 0, type: 'single' })
  assert.deepEqual(by('cityTax'), { kind: 'cityTax', ok: false, amount: 71.05, persons: 29, pax: 20 })
  assert.equal(by('payments')?.ok, false)
  assert.equal(by('sum'), undefined)
  assert.deepEqual(by('total'), { kind: 'total', ok: false, system: 1070, invoice: 1068.05, withoutCityTax: 997 })
})

test('an invoice that matches the quote passes every line; rates given without VAT match with it added', () => {
  const rooms = { single: 3, twin: 13, triple: 0 }
  const rates = { single: 50, twin: 58.18 }
  const terms = billTerms({ ratesIncludeVat: false, focNone: true } as Hotel, undefined, 'Arles')
  const bill = stayBill(rates, rooms, 1, terms)!
  const clean = { ...reading, lines: reading.lines.filter((l) => l.kind === 'room'), total: bill.total, payments: [] }
  const checks = compareReading(clean, { bill, terms, rooms, rates, pax: 20 })
  assert.ok(checks.filter((c) => c.kind !== 'sum').every((c) => c.ok), JSON.stringify(checks))
  // Two nights billed a line per night count as the same rooms.
  const two = stayBill(rates, rooms, 2, terms)!
  const perNight = { ...clean, lines: [...clean.lines, ...clean.lines], total: two.total }
  assert.equal(compareReading(perNight, { bill: two, terms, rooms, rates, pax: 20 }).find((c) => c.kind === 'rooms' && c.type === 'twin')?.ok, true)
  // A table that does not add up to its own total is flagged as a misreading.
  assert.ok(compareReading({ ...clean, total: clean.total + 10 }, { bill, terms, rooms, rates, pax: 20 }).some((c) => c.kind === 'sum'))
})
