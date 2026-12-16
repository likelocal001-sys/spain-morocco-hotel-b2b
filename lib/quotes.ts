// A hotel's price for one group (cotización), recorded by staff from the hotel's email. Wrong prices are the
// costliest mistake in the whole flow, so every term that changes the amount must be chosen explicitly
// (nothing is preselected), every price is checked against a plausible range, the hotel's email is attached
// as proof, and the person confirms the summary before it is saved. The database checks the same rules.
import type { AttachedFile, RoomCounts, RoomType } from './types'

export type PriceBasis = 'room' | 'person'
export type Breakfast = 'included' | 'extra'
export type Vat = 'included' | 'extra'
export type CityTaxTerm = 'included' | 'extra' | 'none'

export interface HotelQuote {
  /** As the hotel wrote it: per room and night, or per person and night. */
  basis: PriceBasis
  /** Prices as typed, in the hotel's basis. */
  prices: Partial<Record<RoomType, number>>
  /** € per room and night, worked out from `prices` and `basis` (what is compared and saved on the stay). */
  perRoom: Partial<Record<RoomType, number>>
  breakfast: Breakfast
  /** € per person per day when breakfast is not included. */
  breakfastPrice?: number
  vat: Vat
  cityTax: CityTaxTerm
  /** € per person per night when the city tax is paid apart. */
  cityTaxAmount?: number
  /** Option held until (ISO date), when the hotel gives one. */
  optionUntil?: string
  /** Screenshot (or PDF) of the hotel's email with the prices. */
  evidence: AttachedFile
  /** Link to the email in Outlook, for whoever has that mailbox. */
  mailUrl?: string
  /** The stay and rooms the price was given for: a later change of dates or rooms makes it stale. */
  forStay: { checkIn: string; checkOut: string; rooms: RoomCounts }
  /** The person ticked that the summary matches the hotel's email. */
  confirmed: true
}

/** Spanish hotel VAT, added when the hotel's price is without it. */
export const HOTEL_VAT = 0.1
export const ROOM_TYPES: RoomType[] = ['single', 'twin', 'triple']
export const PEOPLE: Record<RoomType, number> = { single: 1, twin: 2, triple: 3 }

/** Plausible € per room and night (outside: almost always a typo, e.g. the room count or a total). */
export const RATE_RANGE = { min: 25, max: 1500 }
export const BREAKFAST_RANGE = { min: 3, max: 60 }
export const CITY_TAX_RANGE = { min: 0.5, max: 15 }

export const neededTypes = (rooms: RoomCounts) => ROOM_TYPES.filter((t) => rooms[t] > 0)

export const toPerRoom = (price: number, type: RoomType, basis: PriceBasis) =>
  Math.round((basis === 'person' ? price * PEOPLE[type] : price) * 100) / 100

/** The form while being filled: nothing chosen until the person chooses it. */
export interface QuoteDraft {
  basis?: PriceBasis
  prices: Partial<Record<RoomType, string>>
  breakfast?: Breakfast
  breakfastPrice: string
  vat?: Vat
  cityTax?: CityTaxTerm
  cityTaxAmount: string
  optionUntil: string
  evidence?: AttachedFile
  mailUrl: string
  confirmed: boolean
}

export const emptyDraft = (): QuoteDraft => ({ prices: {}, breakfastPrice: '', cityTaxAmount: '', optionUntil: '', mailUrl: '', confirmed: false })

/** A saved quote back in the form (to correct it): the confirmation must be given again. */
export const draftOf = (q: HotelQuote): QuoteDraft => ({
  basis: q.basis,
  prices: Object.fromEntries(Object.entries(q.prices).map(([k, v]) => [k, String(v)])),
  breakfast: q.breakfast,
  breakfastPrice: q.breakfastPrice != null ? String(q.breakfastPrice) : '',
  vat: q.vat,
  cityTax: q.cityTax,
  cityTaxAmount: q.cityTaxAmount != null ? String(q.cityTaxAmount) : '',
  optionUntil: q.optionUntil ?? '',
  evidence: q.evidence,
  mailUrl: q.mailUrl ?? '',
  confirmed: false,
})

/** "95", "95,50", "1.250,00", "€ 95" → number; anything else → NaN. */
export function parseAmount(raw: string): number {
  let s = raw.trim().replace(/€|eur(os?)?/gi, '').replace(/\s/g, '')
  if (!s) return NaN
  // A comma is the decimal mark (Spanish); dots before it are thousands.
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '')
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : NaN
}

export type QuoteProblem =
  | { code: 'basis' }
  | { code: 'price'; type: RoomType }
  | { code: 'priceFormat'; type: RoomType }
  | { code: 'priceLow'; type: RoomType; perRoom: number }
  | { code: 'priceHigh'; type: RoomType; perRoom: number }
  | { code: 'breakfast' }
  | { code: 'breakfastPrice' }
  | { code: 'vat' }
  | { code: 'cityTax' }
  | { code: 'cityTaxAmount' }
  | { code: 'evidence' }
  | { code: 'mailUrl' }
  | { code: 'optionUntil' }
  | { code: 'confirm' }

/** Warnings worth a second look that do not stop the save. */
export type QuoteWarning = { code: 'tripleBelowTwin' } | { code: 'singleAboveTwin' }

/**
 * Checks the form for the group's rooms. Returns the problems (all of them, in reading order) and, when
 * there are none, the quote to save.
 */
export function checkQuote(
  draft: QuoteDraft,
  stay: { checkIn: string; checkOut: string },
  rooms: RoomCounts,
  today = new Date().toISOString().slice(0, 10),
): { problems: QuoteProblem[]; warnings: QuoteWarning[]; quote?: HotelQuote } {
  const problems: QuoteProblem[] = []
  const warnings: QuoteWarning[] = []
  if (!draft.basis) problems.push({ code: 'basis' })
  const prices: Partial<Record<RoomType, number>> = {}
  const perRoom: Partial<Record<RoomType, number>> = {}
  for (const type of neededTypes(rooms)) {
    const raw = draft.prices[type]?.trim() ?? ''
    if (!raw) {
      problems.push({ code: 'price', type })
      continue
    }
    const value = parseAmount(raw)
    if (!Number.isFinite(value)) {
      problems.push({ code: 'priceFormat', type })
      continue
    }
    prices[type] = value
    if (!draft.basis) continue
    const room = toPerRoom(value, type, draft.basis)
    perRoom[type] = room
    if (room < RATE_RANGE.min) problems.push({ code: 'priceLow', type, perRoom: room })
    else if (room > RATE_RANGE.max) problems.push({ code: 'priceHigh', type, perRoom: room })
  }
  if (perRoom.triple != null && perRoom.twin != null && perRoom.triple < perRoom.twin) warnings.push({ code: 'tripleBelowTwin' })
  if (perRoom.single != null && perRoom.twin != null && perRoom.single > perRoom.twin) warnings.push({ code: 'singleAboveTwin' })

  if (!draft.breakfast) problems.push({ code: 'breakfast' })
  let breakfastPrice: number | undefined
  if (draft.breakfast === 'extra') {
    breakfastPrice = parseAmount(draft.breakfastPrice)
    if (!Number.isFinite(breakfastPrice) || breakfastPrice < BREAKFAST_RANGE.min || breakfastPrice > BREAKFAST_RANGE.max) {
      problems.push({ code: 'breakfastPrice' })
    }
  }
  if (!draft.vat) problems.push({ code: 'vat' })
  if (!draft.cityTax) problems.push({ code: 'cityTax' })
  let cityTaxAmount: number | undefined
  if (draft.cityTax === 'extra') {
    cityTaxAmount = parseAmount(draft.cityTaxAmount)
    if (!Number.isFinite(cityTaxAmount) || cityTaxAmount < CITY_TAX_RANGE.min || cityTaxAmount > CITY_TAX_RANGE.max) {
      problems.push({ code: 'cityTaxAmount' })
    }
  }
  const optionUntil = draft.optionUntil.trim()
  if (optionUntil && (!/^\d{4}-\d{2}-\d{2}$/.test(optionUntil) || optionUntil < today || optionUntil > stay.checkIn)) {
    problems.push({ code: 'optionUntil' })
  }
  if (!draft.evidence?.path) problems.push({ code: 'evidence' })
  const mailUrl = draft.mailUrl.trim()
  if (mailUrl && !/^https:\/\/\S+$/i.test(mailUrl)) problems.push({ code: 'mailUrl' })
  if (!draft.confirmed) problems.push({ code: 'confirm' })

  if (problems.length) return { problems, warnings }
  return {
    problems,
    warnings,
    quote: {
      basis: draft.basis!,
      prices,
      perRoom,
      breakfast: draft.breakfast!,
      ...(breakfastPrice != null ? { breakfastPrice } : {}),
      vat: draft.vat!,
      cityTax: draft.cityTax!,
      ...(cityTaxAmount != null ? { cityTaxAmount } : {}),
      ...(optionUntil ? { optionUntil } : {}),
      evidence: draft.evidence!,
      ...(mailUrl ? { mailUrl } : {}),
      forStay: { checkIn: stay.checkIn, checkOut: stay.checkOut, rooms: { ...rooms } },
      confirmed: true,
    },
  }
}

const nightsOf = (checkIn: string, checkOut: string) =>
  Math.max(0, Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000))

/**
 * What the group costs at this hotel for the whole stay, everything the hotel charges included
 * (rooms, breakfast when apart, VAT when apart, city tax when apart): the figure prices are compared on.
 */
export function quoteTotal(
  q: Pick<HotelQuote, 'perRoom' | 'breakfast' | 'breakfastPrice' | 'vat' | 'cityTax' | 'cityTaxAmount'>,
  rooms: RoomCounts,
  nights: number,
) {
  const people = ROOM_TYPES.reduce((n, t) => n + rooms[t] * PEOPLE[t], 0)
  const roomsPerNight = ROOM_TYPES.reduce((sum, t) => sum + (q.perRoom[t] ?? 0) * rooms[t], 0)
  const breakfastPerNight = q.breakfast === 'extra' ? (q.breakfastPrice ?? 0) * people : 0
  const beforeVat = (roomsPerNight + breakfastPerNight) * nights
  const vat = q.vat === 'extra' ? beforeVat * HOTEL_VAT : 0
  const cityTax = q.cityTax === 'extra' ? (q.cityTaxAmount ?? 0) * people * nights : 0
  const round = (n: number) => Math.round(n * 100) / 100
  return { people, nights, rooms: round(roomsPerNight * nights), breakfast: round(breakfastPerNight * nights), vat: round(vat), cityTax: round(cityTax), total: round(beforeVat + vat + cityTax) }
}

export const quoteNights = (q: Pick<HotelQuote, 'forStay'>) => nightsOf(q.forStay.checkIn, q.forStay.checkOut)

/** The stay's dates or rooms changed after the hotel gave the price: it must be asked again. */
export function quoteIsStale(q: Pick<HotelQuote, 'forStay'>, stay: { checkIn: string; checkOut: string }, rooms: RoomCounts) {
  const f = q.forStay
  return (
    f.checkIn !== stay.checkIn ||
    f.checkOut !== stay.checkOut ||
    ROOM_TYPES.some((t) => (f.rooms[t] ?? 0) !== rooms[t])
  )
}

export const euro = (n: number) =>
  `${n.toLocaleString('es-ES', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })} €`
