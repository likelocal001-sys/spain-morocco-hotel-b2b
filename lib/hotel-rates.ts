// A hotel's room rates are entered once, in the hotel record, and then used for every group placed there.
// A wrong rate is copied into every negotiation, so a change of rates must state every term that changes
// the amount (nothing preselected), stay in a plausible range, cite the hotel's email, and be confirmed.
import { FALLBACK_MAD_PER_EUR, type Currency } from './currency'
import type { CityTax, Hotel, RoomType } from './types'

/** Plausible € per room and night: outside, almost always a typo (a per-person price, a room count, a total). */
export const RATE_RANGE = { min: 25, max: 1500 }
export const BREAKFAST_RANGE = { min: 3, max: 60 }
export const CITY_TAX_RANGE = { min: 0.5, max: 15 }

/** A € range in the hotel's currency (dirhams at a round rate: only typos are caught, not prices judged). */
export function rangeIn(range: { min: number; max: number }, currency: Currency) {
  const k = currency === 'MAD' ? FALLBACK_MAD_PER_EUR : 1
  return { min: range.min * k, max: range.max * k }
}

export type CityTaxMode = 'included' | 'extra' | 'none'

/** How the stored city tax reads as a choice (undefined = never stated). */
export function cityTaxMode(tax?: CityTax): CityTaxMode | undefined {
  if (!tax) return undefined
  if (tax.included) return 'included'
  return tax.amount > 0 ? 'extra' : 'none'
}

/** Everything in the hotel record that changes what a room costs. */
export type RateTerms = Pick<
  Hotel,
  'rates' | 'ratesValidFrom' | 'ratesValidTo' | 'ratesIncludeBreakfast' | 'ratesIncludeDinner' | 'breakfastPrice' | 'ratesIncludeVat' | 'cityTax' | 'ratesEvidence' | 'ratesMailUrl'
>

export const termsKey = (h: Partial<RateTerms>) =>
  JSON.stringify([
    h.rates?.single ?? null,
    h.rates?.twin ?? null,
    h.rates?.triple ?? null,
    h.ratesValidFrom ?? null,
    h.ratesValidTo ?? null,
    h.ratesIncludeBreakfast ?? null,
    h.ratesIncludeBreakfast ? Boolean(h.ratesIncludeDinner) : null,
    h.ratesIncludeBreakfast === false ? (h.breakfastPrice ?? null) : null,
    h.ratesIncludeVat ?? null,
    cityTaxMode(h.cityTax) ?? null,
    cityTaxMode(h.cityTax) === 'extra' ? h.cityTax?.amount : null,
  ])

/** The rates or one of their terms differ from what is saved. */
export const rateTermsChanged = (form: Partial<RateTerms>, saved?: Partial<RateTerms> | null) => termsKey(form) !== termsKey(saved ?? {})

export const hasRates = (h: Partial<RateTerms>) => Object.values(h.rates ?? {}).some((v) => typeof v === 'number' && v > 0)

export type RateProblem =
  | { code: 'rate'; type: RoomType }
  | { code: 'rateLow'; type: RoomType; value: number }
  | { code: 'rateHigh'; type: RoomType; value: number }
  | { code: 'season' }
  | { code: 'seasonOrder' }
  | { code: 'seasonPast' }
  | { code: 'breakfast' }
  | { code: 'breakfastPrice' }
  | { code: 'vat' }
  | { code: 'cityTax' }
  | { code: 'cityTaxAmount' }
  | { code: 'evidence' }
  | { code: 'mailUrl' }
  | { code: 'confirm' }

export type RateWarning = { code: 'tripleBelowTwin' } | { code: 'singleAboveTwin' }

/** Groups always have singles and twins, so both are needed; a triple rate is checked when given. */
const REQUIRED: RoomType[] = ['single', 'twin']

/**
 * The problems that stop rates from being saved (every one, in reading order). Only checked when the
 * rates or their terms changed, so other edits of an older record still save.
 */
export function checkRates(
  form: Partial<RateTerms>,
  confirmed: boolean,
  today = new Date().toISOString().slice(0, 10),
  /** The choice on screen: "extra" is picked before its amount is typed, when the stored tax still reads as none. */
  taxChoice: CityTaxMode | undefined = cityTaxMode(form.cityTax),
  /** The hotel's currency: a Moroccan hotel's amounts are dirhams. */
  currency: Currency = 'EUR',
): { problems: RateProblem[]; warnings: RateWarning[] } {
  const RATE = rangeIn(RATE_RANGE, currency)
  const BREAKFAST = rangeIn(BREAKFAST_RANGE, currency)
  const CITY_TAX = rangeIn(CITY_TAX_RANGE, currency)
  const problems: RateProblem[] = []
  const warnings: RateWarning[] = []
  const rates = form.rates ?? {}
  for (const type of ['single', 'twin', 'triple'] as RoomType[]) {
    const v = rates[type]
    if (v == null || !(v > 0)) {
      if (REQUIRED.includes(type)) problems.push({ code: 'rate', type })
      continue
    }
    if (v < RATE.min) problems.push({ code: 'rateLow', type, value: v })
    else if (v > RATE.max) problems.push({ code: 'rateHigh', type, value: v })
  }
  if (rates.triple != null && rates.twin != null && rates.triple < rates.twin) warnings.push({ code: 'tripleBelowTwin' })
  if (rates.single != null && rates.twin != null && rates.single > rates.twin) warnings.push({ code: 'singleAboveTwin' })

  if (!form.ratesValidFrom || !form.ratesValidTo) problems.push({ code: 'season' })
  else if (form.ratesValidTo < form.ratesValidFrom) problems.push({ code: 'seasonOrder' })
  else if (form.ratesValidTo < today) problems.push({ code: 'seasonPast' })

  if (form.ratesIncludeBreakfast == null) problems.push({ code: 'breakfast' })
  else if (form.ratesIncludeBreakfast === false) {
    const p = form.breakfastPrice
    if (p == null || p < BREAKFAST.min || p > BREAKFAST.max) problems.push({ code: 'breakfastPrice' })
  }
  if (form.ratesIncludeVat == null) problems.push({ code: 'vat' })
  const tax = taxChoice
  if (!tax) problems.push({ code: 'cityTax' })
  else if (tax === 'extra') {
    const a = form.cityTax?.amount ?? 0
    if (a < CITY_TAX.min || a > CITY_TAX.max) problems.push({ code: 'cityTaxAmount' })
  }
  if (!form.ratesEvidence?.path) problems.push({ code: 'evidence' })
  const url = form.ratesMailUrl?.trim()
  if (url && !/^https:\/\/\S+$/i.test(url)) problems.push({ code: 'mailUrl' })
  if (!confirmed) problems.push({ code: 'confirm' })
  return { problems, warnings }
}

