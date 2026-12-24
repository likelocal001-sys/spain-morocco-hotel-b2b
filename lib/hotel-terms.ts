import { daysUntil, nightsBetween, totalRooms } from './format'
import { releaseDaysFor } from './release-terms'
import type { Dict } from './i18n'
import { FALLBACK_FX, hotelCurrency, moneyText, type FxRate } from './currency'
import type { AttachedFile, BusAccess, CityTax, FocRule, Hotel, HotelBank, Lang, RoomCounts, RoomType, StayNegotiation } from './types'

const span = (from?: string, to?: string) => (from || to ? `${from || '…'}–${to || '…'}` : '')

/** "조식 07:00–10:00", "석식 19:30–22:00 · 뷔페 · 1인 €25": one line per meal with any information. */
export function hotelMealLines(hotel: Hotel, t: Dict, lang: Lang, fx: FxRate = FALLBACK_FX) {
  const lines: string[] = []
  const breakfast = span(hotel.breakfastFrom, hotel.breakfastTo)
  if (breakfast) lines.push(`${t.mealBreakfast} ${breakfast}`)
  const dinner = [
    span(hotel.dinnerFrom, hotel.dinnerTo),
    hotel.dinnerMenu ? t[`dinnerMenu_${hotel.dinnerMenu}`] : '',
    hotel.dinnerPrice ? `${t.perPersonShort} ${moneyText(hotel.dinnerPrice, hotelCurrency(hotel), lang, fx)}` : '',
  ].filter(Boolean)
  if (dinner.length) lines.push(`${t.mealDinner} ${dinner.join(' · ')}`)
  return lines
}

/** IBAN length per country for the countries this business pays into (others only get the mod-97 check). */
const IBAN_LENGTH: Record<string, number> = { ES: 24, PT: 25, FR: 27, IT: 27, DE: 22, MA: 28, GB: 22, AD: 24, NL: 18, BE: 16 }

export const normalizeIban = (iban: string) => iban.replace(/[\s-]/g, '').toUpperCase()

/** Checks the IBAN's country length and its mod-97 check digits (a typo almost always fails). */
export function ibanValid(raw: string): boolean {
  const iban = normalizeIban(raw)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false
  const expected = IBAN_LENGTH[iban.slice(0, 2)]
  if (expected && iban.length !== expected) return false
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))
  let rest = 0
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97
  return rest === 1
}

/** "ES7621000418450200051332" → "ES76 2100 0418 4502 0005 1332". */
export const formatIban = (raw: string) => normalizeIban(raw).replace(/(.{4})(?=.)/g, '$1 ')

/** The account money goes to changed (IBAN or holder): a classic invoice-fraud route, so it is checked by phone. */
export function bankChanged(before: HotelBank | undefined, after: HotelBank | undefined) {
  if (!before?.iban) return false
  return (
    normalizeIban(before.iban) !== normalizeIban(after?.iban ?? '') ||
    before.holder.trim().toLowerCase() !== (after?.holder ?? '').trim().toLowerCase()
  )
}

/** Guests in the rooms: Twin (incl. double) = 2, Triple = 3. */
export function personsIn(rooms: RoomCounts) {
  return rooms.single + rooms.twin * 2 + rooms.triple * 3
}

export function busAccessOf(hotel: Pick<Hotel, 'busAccess' | 'busParking'>): BusAccess {
  return hotel.busAccess ?? (hotel.busParking ? 'yes' : 'no')
}

const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The stay has nights outside the season the hotel's default rates are for. */
export function outsideRateSeason(hotel: Hotel, checkIn: string, checkOut: string) {
  if (!hotel.ratesValidFrom && !hotel.ratesValidTo) return false
  const lastNight = addDays(checkOut, -1) < checkIn ? checkIn : addDays(checkOut, -1)
  return Boolean(
    (hotel.ratesValidFrom && checkIn < hotel.ratesValidFrom) || (hotel.ratesValidTo && lastNight > hotel.ratesValidTo),
  )
}

/**
 * Booking wants breakfast but the rates are room only ('add', with the extra cost when known),
 * or the rates include breakfast the booking did not ask for ('included'). null when they match or it is unknown.
 */
export function breakfastMismatch(hotel: Hotel, wantsBreakfast: boolean, rooms: RoomCounts, nights: number) {
  if (hotel.ratesIncludeBreakfast == null) return null
  if (wantsBreakfast && !hotel.ratesIncludeBreakfast)
    return { kind: 'add' as const, extra: hotel.breakfastPrice ? hotel.breakfastPrice * personsIn(rooms) * nights : undefined }
  if (!wantsBreakfast && hotel.ratesIncludeBreakfast) return { kind: 'included' as const }
  return null
}

export type RateBoard = 'bb' | 'hb' | 'ro'

/** What the rates include: breakfast (BB), breakfast and dinner (HB) or the room only (RO). */
export function rateBoard(h: Pick<Hotel, 'ratesIncludeBreakfast' | 'ratesIncludeDinner'>): RateBoard | undefined {
  if (h.ratesIncludeBreakfast == null) return undefined
  return h.ratesIncludeBreakfast ? (h.ratesIncludeDinner ? 'hb' : 'bb') : 'ro'
}

export const boardLabel = (board: RateBoard, t: Dict) => (board === 'hb' ? t.ratesHB : board === 'bb' ? t.ratesBB : t.ratesRO)

/** The tax rates include or add: IVA 10 % in Spain, TVA 20 % in Morocco. */
export const vatLabel = (h: Pick<Hotel, 'city'>, t: Dict) => (hotelCurrency(h) === 'MAD' ? t.rtVatMA : t.rtVat)

/** City tax the guests owe for the stay (€), when the hotel has one set. */
export function cityTaxTotal(hotel: Hotel, rooms: RoomCounts, checkIn: string, checkOut: string) {
  const tax = hotel.cityTax
  if (!tax?.amount) return null
  const nights = nightsBetween(checkIn, checkOut)
  const charged = tax.maxNights ? Math.min(nights, tax.maxNights) : nights
  return { total: tax.amount * personsIn(rooms) * charged, persons: personsIn(rooms), nights: charged, included: Boolean(tax.included) }
}

/** Free rooms a FOC rule gives the group: per so many rooms, or per so many guests. */
export function focCount(rule: FocRule | undefined, rooms: RoomCounts) {
  if (!rule?.every || !rule.free) return 0
  const base = rule.basis === 'persons' ? personsIn(rooms) : totalRooms(rooms)
  return Math.floor(base / rule.every) * rule.free
}

/** Free rooms the hotel owes for the block under its FOC rule. */
export const focRooms = (hotel: Hotel, rooms: RoomCounts) => focCount(hotel.foc, rooms)

/**
 * Days left before the release date (negative once past it), or null when there is no release rule: the
 * booking's own terms when typed, otherwise the hotel's release for that arrival (its season table).
 */
export function daysToRelease(hotel: Hotel | undefined, checkIn: string, today = new Date(), bookingDays?: number) {
  const days = bookingDays ?? releaseDaysFor(hotel, checkIn)
  if (days == null) return null
  return daysUntil(checkIn, today) - days
}

export const pastRelease = (hotel: Hotel | undefined, checkIn: string, today = new Date(), bookingDays?: number) => {
  const left = daysToRelease(hotel, checkIn, today, bookingDays)
  return left != null && left < 0
}

/** What a hotel still lacks before bookings may be assigned to it. */
export type HotelGap = 'address' | 'phone' | 'email' | 'bank' | 'iban'

export function hotelGaps(h: Hotel): HotelGap[] {
  const gaps: HotelGap[] = []
  if (!h.address?.trim()) gaps.push('address')
  if (!h.phone?.trim()) gaps.push('phone')
  if (!h.contacts.some((c) => c.email.trim())) gaps.push('email')
  const bank = h.bank
  if (!bank?.bankName.trim() || !bank.holder.trim() || !bank.iban.trim()) gaps.push('bank')
  else if (!ibanValid(bank.iban)) gaps.push('iban')
  return gaps
}

export const hotelComplete = (h: Hotel) => hotelGaps(h).length === 0

/** A–Z by hotel name for pick lists: accents and case ignored, numbers in number order. */
const nameOrder = new Intl.Collator('es', { sensitivity: 'base', numeric: true })
export const byHotelName = (a: Pick<Hotel, 'nameEs'>, b: Pick<Hotel, 'nameEs'>) => nameOrder.compare(a.nameEs.trim(), b.nameEs.trim())

/** Everything the hotel sheet should hold. The "정보 입력 필요" mark stays until this list is empty. */
export type HotelInfoGap =
  | HotelGap
  | 'city'
  | 'stars'
  | 'rates'
  | 'ratesSeason'
  | 'ratesBasis'
  | 'payment'
  | 'release'
  | 'cancellation'
  | 'cityTax'
  | 'vat'
  | 'foc'
  | 'bus'

export function hotelInfoGaps(h: Hotel): HotelInfoGap[] {
  const gaps: HotelInfoGap[] = []
  if (h.unverified?.includes('city')) gaps.push('city')
  if (h.unverified?.includes('stars')) gaps.push('stars')
  gaps.push(...hotelGaps(h))
  if (!h.rates?.twin) gaps.push('rates')
  if (!h.ratesValidFrom || !h.ratesValidTo) gaps.push('ratesSeason')
  if (h.ratesIncludeBreakfast == null) gaps.push('ratesBasis')
  if (h.paymentDaysBefore == null) gaps.push('payment')
  if (h.releaseDays == null) gaps.push('release')
  if (!h.cancellationPolicy?.trim()) gaps.push('cancellation')
  if (!h.cityTax) gaps.push('cityTax')
  if (h.ratesIncludeVat == null) gaps.push('vat')
  if (!h.foc && !h.focNone) gaps.push('foc')
  if (!h.busAccess) gaps.push('bus')
  return gaps
}

/** What changes the price: without it the system cannot know what the hotel will invoice, so no block is secured. */
export const PRICE_GAPS: HotelInfoGap[] = ['rates', 'ratesBasis', 'vat', 'foc', 'cityTax']

export const priceGaps = (h: Hotel) => hotelInfoGaps(h).filter((g) => PRICE_GAPS.includes(g))

/**
 * The price terms still unknown for one booking: the hotel's sheet, or this booking's own quote (rates, VAT, FOC,
 * city tax from the hotel's email). Hotels change prices from group to group, so the booking's quote is enough.
 */
export function stayPriceGaps(
  h: Hotel,
  n?: Pick<StayNegotiation, 'rates' | 'rate' | 'vatIncluded' | 'foc' | 'focNone' | 'cityTax' | 'quote' | 'ratesSource'>,
): HotelInfoGap[] {
  const hasRates = Boolean(n?.rate) || Object.values(n?.rates ?? {}).some((v) => (v ?? 0) > 0)
  return priceGaps(h).filter(
    (g) =>
      !(
        (g === 'rates' && hasRates) ||
        (g === 'ratesBasis' && (n?.quote || n?.ratesSource === 'candidate')) ||
        (g === 'vat' && n?.vatIncluded != null) ||
        (g === 'foc' && (n?.foc || n?.focNone)) ||
        (g === 'cityTax' && n?.cityTax)
      ),
  )
}

export const gapLabels = (t: Dict): Record<HotelInfoGap, string> => ({
  address: t.gapAddress,
  phone: t.gapPhone,
  email: t.gapEmail,
  bank: t.gapBank,
  iban: t.gapIban,
  city: t.gapCity,
  stars: t.gapStars,
  rates: t.gapRates,
  ratesSeason: t.gapRatesSeason,
  ratesBasis: t.gapRatesBasis,
  payment: t.gapPayment,
  release: t.gapRelease,
  cancellation: t.gapCancellation,
  cityTax: t.gapCityTax,
  vat: t.gapVat,
  foc: t.gapFoc,
  bus: t.gapBus,
})

/** Terms from a hotel's email for one booking, to fill a hotel record that has none. */
export interface FillTerms {
  rates: Partial<Record<RoomType, number>>
  vatIncluded?: boolean
  board?: 'ro' | 'bb' | 'hb'
  foc?: FocRule
  focNone?: boolean
  cityTax?: CityTax
  evidence?: AttachedFile
}

export type FilledField = 'rates' | 'vat' | 'board' | 'foc' | 'cityTax'

/**
 * The hotel record with only its EMPTY price fields filled from this booking's email (never overwriting what it
 * has): its usual rates, VAT, meals, FOC and city tax. Undefined when nothing was empty.
 */
export function fillEmptyHotelTerms(h: Hotel, e: FillTerms): { hotel: Hotel; filled: FilledField[] } | undefined {
  const patch: Partial<Hotel> = {}
  const filled: FilledField[] = []
  const rates = Object.fromEntries(Object.entries(e.rates).filter(([, v]) => typeof v === 'number' && v > 0))
  if (!((h.rates?.twin ?? 0) > 0) && Object.keys(rates).length) {
    patch.rates = { ...h.rates, ...rates }
    if (!h.ratesEvidence && e.evidence) patch.ratesEvidence = e.evidence
    filled.push('rates')
  }
  if (h.ratesIncludeVat == null && e.vatIncluded != null) {
    patch.ratesIncludeVat = e.vatIncluded
    filled.push('vat')
  }
  if (h.ratesIncludeBreakfast == null && e.board) {
    patch.ratesIncludeBreakfast = e.board !== 'ro'
    if (e.board === 'hb') patch.ratesIncludeDinner = true
    filled.push('board')
  }
  if (!h.foc && !h.focNone && (e.focNone || (e.foc && e.foc.every > 0 && e.foc.free > 0))) {
    if (e.focNone) patch.focNone = true
    else patch.foc = { ...e.foc! }
    filled.push('foc')
  }
  if (!h.cityTax && e.cityTax) {
    patch.cityTax = { ...e.cityTax }
    filled.push('cityTax')
  }
  return filled.length ? { hotel: { ...h, ...patch }, filled } : undefined
}
