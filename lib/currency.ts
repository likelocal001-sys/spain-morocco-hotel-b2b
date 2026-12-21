import { CITY_INFO, isKnownCity } from './i18n'
import type { City, Lang } from './types'

/**
 * Moroccan hotels are priced, entered and stored in dirhams (MAD); everything else in euros.
 * Euros shown next to a MAD amount are only a guide at the current rate — nothing is stored converted.
 */
export type Currency = 'EUR' | 'MAD'

/** Used until the day's rate arrives, or when no rate source answers. */
export const FALLBACK_MAD_PER_EUR = 10.8

export interface FxRate {
  /** Dirhams for one euro. */
  madPerEur: number
  /** Day the rate is from (ISO); undefined for the built-in fallback. */
  date?: string
}

export const FALLBACK_FX: FxRate = { madPerEur: FALLBACK_MAD_PER_EUR }

let latest: FxRate = FALLBACK_FX

/** The rate this page last read (the built-in one until then), for code that runs outside components. */
export const currentFx = () => latest

export function rememberFx(fx: FxRate) {
  if (fx.madPerEur > 0) latest = fx
}

export const cityCurrency = (city?: City | string | null): Currency =>
  city && isKnownCity(city as City) && CITY_INFO[city as keyof typeof CITY_INFO].country === 'MA' ? 'MAD' : 'EUR'

export const hotelCurrency = (hotel?: { city?: City | string | null } | null): Currency => cityCurrency(hotel?.city)

const round2 = (n: number) => Math.round(n * 100) / 100

/** Amount in euros (MAD at the given rate). */
export function toEUR(amount: number, currency: Currency, fx: FxRate = currentFx()) {
  return currency === 'EUR' ? amount : round2(amount / fx.madPerEur)
}

/** "1.200 MAD" / "€1,200" style amount in its own currency. */
export function formatMoney(amount: number | undefined, currency: Currency, lang: Lang) {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '—'
  return new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'MAD' ? 'code' : 'symbol',
    ...(currency === 'MAD' ? { minimumFractionDigits: 0 } : {}),
    maximumFractionDigits: 2,
  }).format(amount)
}

/** The euro guide under a MAD amount: "≈ €111". */
export function eurGuide(amount: number, fx: FxRate, lang: Lang) {
  const eur = toEUR(amount, 'MAD', fx)
  return `≈ ${new Intl.NumberFormat(lang === 'ko' ? 'ko-KR' : 'es-ES', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: Math.abs(eur) >= 100 ? 0 : 2,
    minimumFractionDigits: 0,
  }).format(eur)}`
}

/** One-line amount for running text: "1.200 MAD (≈ €111)" for MAD, the plain euro amount otherwise. */
export function moneyText(amount: number | undefined, currency: Currency, lang: Lang, fx: FxRate = currentFx()) {
  if (amount === undefined || amount === null || Number.isNaN(amount)) return '—'
  const main = formatMoney(amount, currency, lang)
  return currency === 'MAD' ? `${main} (${eurGuide(amount, fx, lang)})` : main
}

const NUM = String.raw`\d+(?:[.,]\d+)*`

/** "1,500" / "1.500" (thousands) or "0,5" / "0.5" (decimals) as a number. */
function readNum(v: string) {
  return Number(v.replace(/[.,](?=\d{3}(?:\D|$))/g, '').replace(',', '.'))
}

/**
 * Labels written for euros ("요금 (€/객실·박)", "금액 (EUR)", "(3–60 €)", "€25~€1,500") in the hotel's currency.
 * Euro limits in them become dirhams at the round rate the checks use.
 */
export function currencyLabel(label: string, currency: Currency) {
  if (currency === 'EUR') return label
  const mad = (v: string) => Math.round(readNum(v) * FALLBACK_MAD_PER_EUR).toLocaleString('en-US')
  return label
    .replace(new RegExp(String.raw`€\s*(${NUM})\s*([–~-])\s*€\s*(${NUM})`, 'g'), (_, a, sep, b) => `${mad(a)}${sep}${mad(b)} MAD`)
    .replace(new RegExp(String.raw`(${NUM})\s*([–~-])\s*(${NUM})\s*€`, 'g'), (_, a, sep, b) => `${mad(a)}${sep}${mad(b)} MAD`)
    .replace(new RegExp(String.raw`€\s*(${NUM})`, 'g'), (_, a) => `${mad(a)} MAD`)
    .replace(new RegExp(String.raw`(${NUM})\s*€`, 'g'), (_, a) => `${mad(a)} MAD`)
    .replace(/\bEUR\b|€/g, 'MAD')
}

/** Sums amounts in several currencies: per currency, and in euros at the rate. */
export function sumMoney(parts: { amount: number; currency: Currency }[], fx: FxRate = currentFx()) {
  const by: Partial<Record<Currency, number>> = {}
  let eur = 0
  for (const p of parts) {
    by[p.currency] = round2((by[p.currency] ?? 0) + p.amount)
    eur += toEUR(p.amount, p.currency, fx)
  }
  const currencies = Object.keys(by) as Currency[]
  return { by, eur: round2(eur), currencies, single: currencies.length === 1 ? currencies[0] : undefined }
}

/** Dirhams per euro from an exchange-rate API answer (open.er-api.com or the fawazahmed0 currency API). */
export function readFxAnswer(body: unknown): FxRate | undefined {
  if (!body || typeof body !== 'object') return undefined
  const b = body as Record<string, unknown>
  const rates = (b.rates ?? b.eur) as Record<string, unknown> | undefined
  const mad = Number(rates?.MAD ?? rates?.mad)
  if (!Number.isFinite(mad) || mad < 5 || mad > 20) return undefined
  const unix = Number(b.time_last_update_unix)
  const date = Number.isFinite(unix) && unix > 0 ? new Date(unix * 1000).toISOString().slice(0, 10) : typeof b.date === 'string' ? b.date : undefined
  return { madPerEur: Math.round(mad * 10000) / 10000, ...(date ? { date } : {}) }
}

/** A message built around an amount: its euro limits in the hotel's currency, the amount itself left as given. */
export function currencyMessage(build: (value: string) => string, value: string, currency: Currency) {
  return currencyLabel(build('\u0001'), currency).replace('\u0001', value)
}

/** Stay amounts (each in its stay's currency) as one euro amount, for what the agency is billed. */
export function staysInEUR(parts: { amount: number; city?: City | string | null }[], fx: FxRate = currentFx()) {
  return round2(parts.reduce((sum, p) => sum + toEUR(p.amount, cityCurrency(p.city), fx), 0))
}

/** A euro amount in the given currency (the reverse of `toEUR`). */
export function fromEUR(amount: number, currency: Currency, fx: FxRate = currentFx()) {
  return currency === 'EUR' ? amount : round2(amount * fx.madPerEur)
}
