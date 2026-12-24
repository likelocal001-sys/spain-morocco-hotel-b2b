// What a hotel will invoice for one stay: rooms × rate × nights, less the free rooms of its FOC rule, plus VAT
// when the rates were given without it. Worked in whole cents, so it agrees with the invoice to the cent.
// City tax is never part of it: the agency wants invoices without it (one that carries it is asked again).
import { cityCurrency } from './currency'
import { focCount, personsIn } from './hotel-terms'
import type { CityTax, FocRule, Hotel, RoomCounts, RoomType, StayNegotiation } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']
const toCents = (n: number) => Math.round(n * 100)
const fromCents = (c: number) => c / 100

/** VAT on hotel stays: IVA 10 % in Spain, TVA 20 % in Morocco (the rates' label says which). */
export const vatPercentFor = (city: string) => (cityCurrency(city) === 'MAD' ? 20 : 10)

export interface BillTerms {
  /** false = the rates were given without VAT, which is added. Unknown (undefined) counts as included. */
  vatIncluded?: boolean
  vatPercent: number
  foc?: FocRule
  cityTax?: CityTax
}

type QuoteTerms = Pick<StayNegotiation, 'vatIncluded' | 'foc' | 'focNone' | 'cityTax'>

/** The terms a stay is invoiced on: this booking's quote first (its email may say "+ IVA"), else the hotel's. */
export function billTerms(hotel: Hotel | undefined, n: QuoteTerms | undefined, city: string): BillTerms {
  const foc = n?.focNone ? undefined : n?.foc ?? (hotel?.focNone ? undefined : hotel?.foc)
  return { vatIncluded: n?.vatIncluded ?? hotel?.ratesIncludeVat, vatPercent: vatPercentFor(city), foc, cityTax: n?.cityTax ?? hotel?.cityTax }
}

/** How many rooms the FOC rule gives free, and which type (the guide's: a single unless the rule says otherwise). */
export function focFree(rule: FocRule | undefined, rooms: RoomCounts, rates: Partial<Record<RoomType, number>> = {}) {
  const count = focCount(rule, rooms)
  if (!rule || count <= 0) return undefined
  const booked = TYPES.filter((k) => rooms[k] > 0)
  // The rule's room type (a single by default) when the group books it, else the cheapest room booked.
  const want = rule.place ? 'twin' : (rule.roomType ?? 'single')
  const type =
    rooms[want] > 0
      ? want
      : [...booked].sort((a, b) => (rates[a] ?? Infinity) - (rates[b] ?? Infinity))[0]
  if (!type) return undefined
  // A free bed in a twin: two of them make a room, so as many as there are beds in the twins booked.
  if (rule.place && type === 'twin') return { type, rooms: Math.min(count, rooms.twin * 2), place: true as const }
  return { type, rooms: Math.min(count, rooms[type]) }
}

export interface StayBill {
  nights: number
  lines: { type: RoomType; rooms: number; rate: number; amount: number }[]
  /** rooms × rate × nights before the free rooms. */
  gross: number
  /** Free rooms, or with `place` free beds in twins (half a twin each). */
  foc?: { type: RoomType; rooms: number; amount: number; place?: boolean }
  /** After the free rooms, before VAT is added. */
  net: number
  /** VAT added because the rates were without it (worked on the whole amount). */
  vatAdded?: { percent: number; amount: number }
  /** What the invoice should come to (city tax apart). */
  total: number
  /** The same with VAT worked line by line, as some hotels do (only when it comes out different). */
  altTotal?: number
}

/** The stay's bill at these rates; undefined when a booked room type has no rate. */
export function stayBill(
  rates: Partial<Record<RoomType, number>>,
  rooms: RoomCounts,
  nights: number,
  terms?: BillTerms,
): StayBill | undefined {
  const lines: StayBill['lines'] = []
  const lineCents: Partial<Record<RoomType, number>> = {}
  for (const type of TYPES) {
    if (!(rooms[type] > 0)) continue
    const rate = rates[type]
    if (rate == null || !Number.isFinite(rate)) return undefined
    lineCents[type] = toCents(rate) * rooms[type] * nights
    lines.push({ type, rooms: rooms[type], rate, amount: fromCents(lineCents[type]!) })
  }
  const grossC = Object.values(lineCents).reduce((s, c) => s + (c ?? 0), 0)
  if (!(grossC > 0)) return undefined
  const free = focFree(terms?.foc, rooms, rates)
  // A free bed is half the twin's price, a free room the whole price.
  const focC = free ? (free.place ? Math.round(toCents(rates[free.type] ?? 0) / 2) : toCents(rates[free.type] ?? 0)) * free.rooms * nights : 0
  const netC = grossC - focC
  const foc = free ? { ...free, amount: fromCents(focC) } : undefined
  if (!(terms && terms.vatIncluded === false)) return { nights, lines, gross: fromCents(grossC), foc, net: fromCents(netC), total: fromCents(netC) }
  const pct = terms.vatPercent
  const vatC = Math.round((netC * pct) / 100)
  // Line by line: each room type's amount (less its free rooms) gets its own rounded VAT.
  const perLineC = TYPES.reduce((s, type) => {
    const c = (lineCents[type] ?? 0) - (free?.type === type ? focC : 0)
    return c > 0 ? s + Math.round((c * pct) / 100) : s
  }, 0)
  return {
    nights,
    lines,
    gross: fromCents(grossC),
    foc,
    net: fromCents(netC),
    vatAdded: { percent: pct, amount: fromCents(vatC) },
    total: fromCents(netC + vatC),
    ...(perLineC !== vatC ? { altTotal: fromCents(netC + perLineC) } : {}),
  }
}

/** The city tax for the rooms booked (every person in them, each night up to the hotel's limit), when it is not in the rates. */
export function expectedCityTax(tax: CityTax | undefined, rooms: RoomCounts, nights: number) {
  if (!tax?.amount || tax.included) return undefined
  const charged = tax.maxNights ? Math.min(nights, tax.maxNights) : nights
  const persons = personsIn(rooms)
  return { perNight: tax.amount, persons, nights: charged, amount: fromCents(toCents(tax.amount) * persons * charged) }
}

/** An invoice matches the system only to the cent (either way of rounding the VAT). */
export const INVOICE_TOLERANCE = 0

const sameCents = (a: number, b: number) => toCents(a) === toCents(b)

/** The bill amount the invoice equals (its total or the line-by-line VAT total), or undefined. */
export function invoiceMatch(invoice: number, bill: Pick<StayBill, 'total' | 'altTotal'> | undefined) {
  if (!bill) return undefined
  if (sameCents(invoice, bill.total)) return bill.total
  if (bill.altTotal !== undefined && sameCents(invoice, bill.altTotal)) return bill.altTotal
  return undefined
}

export const invoiceMatches = (invoice: number, system: number | Pick<StayBill, 'total' | 'altTotal'> | undefined) =>
  system === undefined ? false : typeof system === 'number' ? sameCents(invoice, system) : invoiceMatch(invoice, system) !== undefined

export type InvoiceCause =
  | { kind: 'rooms'; type: RoomType; delta: number }
  | { kind: 'focMissing'; type: RoomType; rooms: number }
  | { kind: 'vatInRates' }
  | { kind: 'vatOnTop' }
  | { kind: 'rounding' }
  | { kind: 'cityTax'; amount: number }

/**
 * What most likely makes the invoice (rooms part, city tax apart) differ from the bill: a whole number of rooms
 * of one type, the free rooms left out, VAT added to VAT-included rates or left off, or VAT rounding.
 */
export function invoiceCauses(invoice: number, bill: StayBill, terms?: BillTerms, cityTax?: number): InvoiceCause[] {
  if (invoiceMatch(invoice, bill) !== undefined) return []
  // The city tax on the invoice, alone or with another difference.
  if (cityTax && invoice > cityTax) {
    const rest = fromCents(toCents(invoice) - toCents(cityTax))
    if (invoiceMatch(rest, bill) !== undefined) return [{ kind: 'cityTax', amount: cityTax }]
    const others = invoiceCauses(rest, bill, terms)
    if (others.length && others[0].kind !== 'rounding') return [{ kind: 'cityTax', amount: cityTax }, ...others]
  }
  const diffC = toCents(invoice) - toCents(bill.total)
  const out: InvoiceCause[] = []
  const pct = bill.vatAdded?.percent ?? 0
  const withVat = (c: number) => (bill.vatAdded ? c + Math.round((c * pct) / 100) : c)
  for (const l of bill.lines) {
    const perRoom = withVat(toCents(l.rate) * bill.nights)
    if (perRoom > 0 && diffC % perRoom === 0) {
      const delta = diffC / perRoom
      if (delta !== 0 && Math.abs(delta) <= l.rooms + 5) out.push({ kind: 'rooms', type: l.type, delta })
    }
  }
  if (bill.foc && diffC === withVat(toCents(bill.foc.amount))) out.push({ kind: 'focMissing', type: bill.foc.type, rooms: bill.foc.rooms })
  const vatPct = bill.vatAdded?.percent ?? terms?.vatPercent ?? 10
  if (bill.vatAdded && diffC === -toCents(bill.vatAdded.amount)) out.push({ kind: 'vatInRates' })
  if (!bill.vatAdded && diffC === Math.round((toCents(bill.total) * vatPct) / 100)) out.push({ kind: 'vatOnTop' })
  if (!out.length && Math.abs(diffC) <= bill.lines.length + 1) out.push({ kind: 'rounding' })
  return out
}
