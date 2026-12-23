// What a hotel will invoice for one stay: rooms × rate × nights, less the free rooms of its FOC rule, plus VAT
// when the rates were given without it. City tax is never part of it: the agency wants invoices without it.
import { cityCurrency } from './currency'
import { focCount } from './hotel-terms'
import type { FocRule, Hotel, RoomCounts, RoomType, StayNegotiation } from './types'

const TYPES: RoomType[] = ['single', 'twin', 'triple']
const cents = (n: number) => Math.round(n * 100) / 100

/** VAT on hotel stays: IVA 10 % in Spain, TVA 20 % in Morocco (the rates' label says which). */
export const vatPercentFor = (city: string) => (cityCurrency(city) === 'MAD' ? 20 : 10)

export interface BillTerms {
  /** false = the rates were given without VAT, which is added. Unknown (undefined) counts as included. */
  vatIncluded?: boolean
  vatPercent: number
  foc?: FocRule
}

/** The terms a stay is invoiced on: this booking's quote first (its email may say "+ IVA"), else the hotel's. */
export function billTerms(hotel: Hotel | undefined, n: Pick<StayNegotiation, 'vatIncluded'> | undefined, city: string): BillTerms {
  return { vatIncluded: n?.vatIncluded ?? hotel?.ratesIncludeVat, vatPercent: vatPercentFor(city), foc: hotel?.foc }
}

/** How many rooms the FOC rule gives free, and which type (the guide's: a single unless the rule says otherwise). */
export function focFree(rule: FocRule | undefined, rooms: RoomCounts, rates: Partial<Record<RoomType, number>> = {}) {
  const count = focCount(rule, rooms)
  if (!rule || count <= 0) return undefined
  const booked = TYPES.filter((k) => rooms[k] > 0)
  // The rule's room type (a single by default) when the group books it, else the cheapest room booked.
  const want = rule.roomType ?? 'single'
  const type =
    rooms[want] > 0
      ? want
      : [...booked].sort((a, b) => (rates[a] ?? Infinity) - (rates[b] ?? Infinity))[0]
  if (!type) return undefined
  return { type, rooms: Math.min(count, rooms[type]) }
}

export interface StayBill {
  nights: number
  lines: { type: RoomType; rooms: number; rate: number; amount: number }[]
  /** rooms × rate × nights before the free rooms. */
  gross: number
  foc?: { type: RoomType; rooms: number; amount: number }
  /** After the free rooms, before VAT is added. */
  net: number
  /** VAT added because the rates were without it. */
  vatAdded?: { percent: number; amount: number }
  /** What the invoice should come to. */
  total: number
}

/** The stay's bill at these rates; undefined when a booked room type has no rate. */
export function stayBill(
  rates: Partial<Record<RoomType, number>>,
  rooms: RoomCounts,
  nights: number,
  terms?: BillTerms,
): StayBill | undefined {
  const lines: StayBill['lines'] = []
  for (const type of TYPES) {
    if (!(rooms[type] > 0)) continue
    const rate = rates[type]
    if (rate == null || !Number.isFinite(rate)) return undefined
    lines.push({ type, rooms: rooms[type], rate, amount: cents(rate * rooms[type] * nights) })
  }
  const gross = cents(lines.reduce((s, l) => s + l.amount, 0))
  if (!(gross > 0)) return undefined
  const free = focFree(terms?.foc, rooms, rates)
  const foc = free ? { ...free, amount: cents((rates[free.type] ?? 0) * free.rooms * nights) } : undefined
  const net = cents(gross - (foc?.amount ?? 0))
  const vatAdded =
    terms && terms.vatIncluded === false ? { percent: terms.vatPercent, amount: cents((net * terms.vatPercent) / 100) } : undefined
  return { nights, lines, gross, foc, net, vatAdded, total: cents(net + (vatAdded?.amount ?? 0)) }
}

/** An invoice matches the system when it is within this much (rounding of VAT per line). */
export const INVOICE_TOLERANCE = 1

export const invoiceMatches = (invoice: number, system: number | undefined) =>
  system !== undefined && Math.abs(invoice - system) <= INVOICE_TOLERANCE
