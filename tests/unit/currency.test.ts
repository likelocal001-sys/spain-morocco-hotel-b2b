// Moroccan hotels in dirhams (MAD) with a euro guide; everything else in euros. Run: pnpm test:unit
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cityCurrency,
  currencyLabel,
  currencyMessage,
  formatMoney,
  fromEUR,
  moneyText,
  readFxAnswer,
  staysInEUR,
  sumMoney,
  toEUR,
} from '@/lib/currency'
import { checkRates } from '@/lib/hotel-rates'
import { checkQuote } from '@/lib/stay-quote'
import { confirmedHotelsTotal } from '@/lib/hotel-approval'
import { stayPayments } from '@/lib/format'
import type { Reservation } from '@/lib/types'

const fx = { madPerEur: 10 }

test('currency: Moroccan cities are in MAD, the rest in EUR', () => {
  assert.equal(cityCurrency('Marrakech'), 'MAD')
  assert.equal(cityCurrency('Tanger'), 'MAD')
  assert.equal(cityCurrency('Madrid'), 'EUR')
  assert.equal(cityCurrency('Lisboa'), 'EUR')
  assert.equal(cityCurrency('Somewhere new'), 'EUR')
  assert.equal(cityCurrency(undefined), 'EUR')
})

test('currency: MAD amounts show dirhams with the euro guide at the rate', () => {
  assert.match(formatMoney(1200, 'MAD', 'es'), /MAD/)
  assert.equal(toEUR(1200, 'MAD', fx), 120)
  assert.equal(toEUR(120, 'EUR', fx), 120)
  assert.equal(fromEUR(120, 'MAD', fx), 1200)
  const text = moneyText(1200, 'MAD', 'ko', fx)
  assert.match(text, /^MAD\s?1,200 \(≈ €120\)$/)
  assert.equal(moneyText(120, 'EUR', 'ko', fx), formatMoney(120, 'EUR', 'ko'))
  assert.equal(moneyText(undefined, 'MAD', 'ko', fx), '—')
})

test('currency: sums keep each currency and give the whole in euros', () => {
  const sum = sumMoney([{ amount: 100, currency: 'EUR' }, { amount: 1000, currency: 'MAD' }, { amount: 500, currency: 'MAD' }], fx)
  assert.deepEqual(sum.by, { EUR: 100, MAD: 1500 })
  assert.equal(sum.eur, 250)
  assert.equal(sum.single, undefined)
  assert.equal(sumMoney([{ amount: 1000, currency: 'MAD' }], fx).single, 'MAD')
  assert.equal(staysInEUR([{ amount: 100, city: 'Madrid' }, { amount: 1000, city: 'Fes' }], fx), 200)
})

test('currency: euro labels and limits read in dirhams for a Moroccan hotel', () => {
  assert.equal(currencyLabel('룸 타입별 기본 요금 (€/객실·박)', 'MAD'), '룸 타입별 기본 요금 (MAD/객실·박)')
  assert.equal(currencyLabel('금액 (EUR)', 'MAD'), '금액 (MAD)')
  assert.equal(currencyLabel('조식 1인 가격 (3–60 €)', 'MAD'), '조식 1인 가격 (32–648 MAD)')
  assert.equal(currencyLabel('1실 1박 €25~€1,500 범위가 아닙니다', 'MAD'), '1실 1박 270~16,200 MAD 범위가 아닙니다')
  assert.equal(currencyLabel('fuera de 25–1.500 € por habitación', 'MAD'), 'fuera de 270–16,200 MAD por habitación')
  assert.equal(currencyLabel('tasa (0,5–15 €)', 'MAD'), 'tasa (5–162 MAD)')
  assert.equal(currencyLabel('룸 (€/객실·박)', 'EUR'), '룸 (€/객실·박)')
  // The amount inside a message is left as given (its euro guide is not turned into dirhams).
  assert.equal(currencyMessage((v) => `${v} (최대 1500 €)`, 'MAD 900 (≈ €83)', 'MAD'), 'MAD 900 (≈ €83) (최대 16,200 MAD)')
})

test('currency: plausibility checks scale to dirhams', () => {
  const terms = { rates: { single: 900, twin: 1100 }, ratesValidFrom: '2027-01-01', ratesValidTo: '2027-12-31', ratesIncludeBreakfast: true, ratesIncludeVat: true, cityTax: { amount: 0 }, ratesEvidence: { name: 'a', size: 1, path: 'x' } }
  const codes = (cur: 'EUR' | 'MAD') => checkRates(terms, true, '2027-01-01', 'none', cur).problems.map((p) => p.code)
  assert.deepEqual(codes('MAD'), [])
  assert.deepEqual(codes('EUR'), [])
  const low = { ...terms, rates: { single: 90, twin: 110 } }
  assert.deepEqual(checkRates(low, true, '2027-01-01', 'none', 'MAD').problems.map((p) => p.code), ['rateLow', 'rateLow'])
  const draft = { rates: { twin: 1600 }, vatIncluded: true, board: 'bb' as const, focNone: true, cityTaxNone: true, depositChoice: 'none' as const, evidence: { name: 'a', size: 1, path: 'x' }, confirmBy: '2027-01-05', releaseDays: 7, cancelPolicy: '7 días' }
  const rooms = { single: 0, twin: 5, triple: 0 }
  assert.deepEqual(checkQuote(draft, rooms, true, '2027-02-01', '2027-01-01', 'MAD'), [])
  assert.deepEqual(checkQuote(draft, rooms, true, '2027-02-01', '2027-01-01', 'EUR').map((p) => p.code), ['rateRange'])
})

test('currency: the confirmed total keeps Moroccan stays in dirhams; a euro total splits back into dirhams', () => {
  const stays = [
    { id: 's1', city: 'Sevilla', checkIn: '2027-03-10', checkOut: '2027-03-11', stars: 4, hotelId: 'a', requestTags: [] },
    { id: 's2', city: 'Fes', checkIn: '2027-03-11', checkOut: '2027-03-12', stars: 4, hotelId: 'b', requestTags: [] },
  ]
  const file = { name: 'q.png', size: 1, path: 'p' }
  const quote = { at: 'x', by: 'u', byName: 'U', evidence: file }
  const neg = (single: number, twin: number) => ({ steps: ['optionHeld'], rates: { single, twin }, deposit: 0, quote })
  const r = {
    id: 'r',
    status: 'in_progress',
    rooms: { single: 1, twin: 2, triple: 0 },
    stays,
    negotiation: { s1: neg(90, 110), s2: neg(900, 1100) },
    hotelApprovals: {
      s1: { hotelId: 'a', single: 90, twin: 110, deposit: 0, quotePath: file.path, at: 'y' },
      s2: { hotelId: 'b', single: 900, twin: 1100, deposit: 0, quotePath: file.path, at: 'y' },
    },
  } as unknown as Reservation
  const sum = confirmedHotelsTotal(r, () => undefined)
  assert.equal(sum.total, 90 + 220)
  assert.equal(sum.mad, 900 + 2200)
  // A one-stay Moroccan booking billed 300 € without a stay amount: the hotel is owed the dirhams.
  const one = { ...r, stays: [stays[1]], negotiation: {}, finalAmount: 300 } as unknown as Reservation
  assert.equal(stayPayments(one)[0].amount, 300 * 10.8)
})

test('currency: exchange-rate answers', () => {
  assert.deepEqual(readFxAnswer({ result: 'success', time_last_update_unix: 1797811200, rates: { MAD: 10.7712 } }), { madPerEur: 10.7712, date: '2026-12-21' })
  assert.deepEqual(readFxAnswer({ date: '2026-12-21', eur: { mad: 10.77 } }), { madPerEur: 10.77, date: '2026-12-21' })
  assert.equal(readFxAnswer({ rates: { MAD: 0.09 } }), undefined)
  assert.equal(readFxAnswer(null), undefined)
})

test('hotel terms: half board and the tax by country', async () => {
  const { rateBoard, vatLabel } = await import('@/lib/hotel-terms')
  const { dictionaries } = await import('@/lib/i18n')
  const t = dictionaries.ko
  assert.equal(rateBoard({ ratesIncludeBreakfast: true, ratesIncludeDinner: true }), 'hb')
  assert.equal(rateBoard({ ratesIncludeBreakfast: true }), 'bb')
  assert.equal(rateBoard({ ratesIncludeBreakfast: false }), 'ro')
  assert.equal(rateBoard({}), undefined)
  assert.equal(vatLabel({ city: 'Fes' }, t), '부가세 TVA 20%')
  assert.equal(vatLabel({ city: 'Madrid' }, t), '부가세 IVA 10%')
})

test('fx: the day is taken in Morocco', async () => {
  const { fxToday } = await import('@/lib/fx-server')
  assert.equal(fxToday(new Date('2026-12-21T11:00:00Z')), '2026-12-21')
  assert.equal(fxToday(new Date('2026-12-22T00:30:00Z')), '2026-12-22')
})
