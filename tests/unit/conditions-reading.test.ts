import assert from 'node:assert/strict'
import { test } from 'node:test'
import { conditionsToDraft, parseConditions, redactConditionsText, roomRates, unreadFigures } from '../../lib/conditions-reading'
import { stayBill } from '../../lib/stay-bill'

const MAIL = `HOTEL CHECKIN MADRID MOSTOLES 4* - Madrid
DBL AD: 38€ ppax/nt
SUPL. SGL: +33€ ppax/nt→ Max. 2 duis
DESC. 3R PAX: -10%
1 FREE CADA 25 PAX DE PAGO EN DBL
Comisión agencia 8%
Tel. +34 912 345 678
reservas@hotel.example
Precios netos e IVA Incluido
Release: 30 días antes de la entrada`

test('the conditions email is sent without contacts or commission', () => {
  const lines = redactConditionsText(MAIL, ['KCT 0115 LM'])
  assert.ok(lines.includes('DBL AD: 38€ ppax/nt'))
  assert.ok(!lines.some((l) => /comisi|@|912/i.test(l)))
})

test('prices per person become room prices; the FOC is a bed in a double', () => {
  const reading = parseConditions({
    priceBasis: 'person', twin: 38, singleSupplement: 33, thirdPersonDiscountPercent: 10, maxSingles: 2, board: 'bb',
    vatIncluded: true, focEvery: 25, focFree: 1, focBasis: 'persons', focUnit: 'bedInTwin', releaseDays: 30,
    deposits: [{ percent: 20, when: 'atRelease' }, { percent: 80, when: 'daysBeforeArrival', days: 7 }],
  })!
  assert.deepEqual(roomRates(reading), { twin: 76, single: 71, triple: 110.2 })
  assert.deepEqual(unreadFigures(reading, redactConditionsText(MAIL).join('\n')), [])
  const draft = conditionsToDraft(reading, { checkIn: '2027-01-22' })
  assert.deepEqual(draft.foc, { every: 25, free: 1, basis: 'persons', roomType: 'twin', place: true })
  assert.deepEqual(draft.depositParts, [{ percent: 20, due: '2026-12-23' }, { percent: 80, due: '2027-01-15' }])
  assert.equal(draft.releaseDays, 30)
})

test("KCT 0115 LM in Madrid: the hotel's invoice of 1,315.00 € is the system's bill", () => {
  const rates = { single: 71, twin: 76 }
  const rule = { every: 25, free: 1, basis: 'persons' as const, roomType: 'twin' as const, place: true }
  // The invoice: 3 singles and 16 twins, one twin free and one at half (38 €) = 19 rooms.
  const invoiced = stayBill(rates, { single: 3, twin: 16, triple: 0 }, 1, { vatIncluded: true, vatPercent: 10, foc: rule })!
  assert.equal(invoiced.gross, 1429)
  // 35 persons: one free bed (½ twin).
  assert.deepEqual(invoiced.foc, { type: 'twin', rooms: 1, amount: 38, place: true })
  assert.equal(invoiced.total, 1391)
})

test('the Madrid invoice read line by line: T15·S3 with one free bed, against the rooms the system holds', async () => {
  const { compareReading } = await import('../../lib/invoice-reading')
  const rates = { single: 71, twin: 76 }
  const terms = { vatIncluded: true, vatPercent: 10, foc: { every: 25, free: 1, basis: 'persons' as const, roomType: 'twin' as const, place: true } }
  const line = (roomType: 'single' | 'twin', amount: number) => ({ kind: 'room' as const, label: 'STANDARD', roomType, quantity: 1, nights: 1, unitPrice: amount, amount })
  const reading = {
    lines: [...Array(3).fill(line('single', 71)), line('twin', 0), line('twin', 38), ...Array(14).fill(line('twin', 76))],
    total: 1315,
    payments: [],
  }
  const held = { single: 3, twin: 15, triple: 0 }
  const bill = stayBill(rates, held, 1, terms)!
  assert.equal(bill.total, 1315)
  const checks = compareReading(reading as never, { bill, terms, rooms: held, rates, pax: 33 })
  assert.deepEqual(checks.find((c) => c.kind === 'rooms' && c.type === 'twin'), { kind: 'rooms', type: 'twin', ok: true, system: 15, invoice: 15 })
  assert.deepEqual(checks.find((c) => c.kind === 'foc'), { kind: 'foc', ok: true, system: 1, invoice: 1, type: 'twin', place: true })
  assert.ok(checks.find((c) => c.kind === 'rate' && c.type === 'twin')?.ok)
})
